import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { TransactionRunner } from '../../../common/database/transaction-runner';
import {
  IdempotencyKeyConflictError,
  ValidationFailedError,
} from '../../../common/errors/domain.error';
import { formatMgAsGrams } from '../../../common/money/money';
import { TradeSide } from '../../../common/trading/trade-side.enum';
import { AppConfig } from '../../../config/app.config';
import { PricingService } from '../../pricing/pricing.service';
import { Asset } from '../../wallets/asset.enum';
import { WalletService } from '../../wallets/wallet.service';
import { IDEMPOTENCY_INDEX_NAME, Order, OrderDocument, OrderStatus } from '../order.schema';

export interface PlaceOrderCommand {
  userId: Types.ObjectId;
  idempotencyKey: string;
  side: TradeSide;
  quantityMg: bigint;
}

export interface PlacementResult {
  order: OrderDocument;
  /** True when the idempotency key had been used before and the stored order was returned. */
  replayed: boolean;
}

/** What a user has to put up for an order: Rials to buy, gold to sell. */
export function reservationOf(order: Pick<Order, 'side' | 'quantityMg' | 'totalRial'>): {
  asset: Asset;
  amount: bigint;
} {
  return order.side === TradeSide.BUY
    ? { asset: Asset.IRR, amount: order.totalRial }
    : { asset: Asset.GOLD, amount: order.quantityMg };
}

/**
 * Step 1 of the order flow: validate, price, and atomically record the order together with the
 * reservation of the user's funds.
 */
@Injectable()
export class OrderPlacementService {
  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<Order>,
    private readonly wallets: WalletService,
    private readonly pricing: PricingService,
    private readonly transactions: TransactionRunner,
    private readonly config: AppConfig,
  ) {}

  async place(command: PlaceOrderCommand): Promise<PlacementResult> {
    this.validate(command);

    // Fast path for retries. Correctness does not depend on it: the unique index below is what
    // actually decides between concurrent requests carrying the same key.
    const existing = await this.findByKey(command);
    if (existing) return this.replay(existing, command);

    const { unitPriceRial, totalRial } = this.pricing.quote(command.side, command.quantityMg);
    const orderId = new Types.ObjectId();

    try {
      const order = await this.transactions.run(async (session) => {
        const now = new Date();
        // `create` with a fresh plain object on every attempt: the transaction may be retried.
        const [created] = await this.orderModel.create(
          [
            {
              _id: orderId,
              userId: command.userId,
              idempotencyKey: command.idempotencyKey,
              side: command.side,
              quantityMg: command.quantityMg,
              unitPriceRial,
              totalRial,
              status: OrderStatus.RESERVED,
              statusHistory: [{ status: OrderStatus.RESERVED, at: now }],
              expiresAt: new Date(now.getTime() + this.config.order.ttlMs),
              // Gives the request handler a head start before the recovery worker steps in,
              // which it will if this process dies before finishing the order.
              nextRecoveryAt: new Date(now.getTime() + this.config.recovery.leaseMs),
              recoveryAttempts: 0,
            },
          ],
          { session },
        );

        await this.wallets.reserve(
          {
            userId: command.userId,
            ...reservationOf(created),
            orderId,
            description: `Reserve for ${command.side} order`,
          },
          session,
        );
        return created;
      });
      return { order, replayed: false };
    } catch (error) {
      if (!isIdempotencyKeyViolation(error)) throw error;
      // Lost the race against a concurrent request with the same key: its order is the result.
      const winner = await this.findByKey(command);
      if (!winner) throw error;
      return this.replay(winner, command);
    }
  }

  private validate(command: PlaceOrderCommand): void {
    const { minQuantityMg, maxQuantityMg } = this.config.order;
    if (command.quantityMg < minQuantityMg || command.quantityMg > maxQuantityMg) {
      throw new ValidationFailedError(
        `Quantity must be between ${formatMgAsGrams(minQuantityMg)} and ` +
          `${formatMgAsGrams(maxQuantityMg)} grams`,
      );
    }
  }

  private findByKey(command: PlaceOrderCommand): Promise<OrderDocument | null> {
    return this.orderModel
      .findOne({ userId: command.userId, idempotencyKey: command.idempotencyKey })
      .exec();
  }

  private replay(existing: OrderDocument, command: PlaceOrderCommand): PlacementResult {
    if (existing.side !== command.side || existing.quantityMg !== command.quantityMg) {
      throw new IdempotencyKeyConflictError(
        'This Idempotency-Key was already used for a different order',
        { orderId: existing.id },
      );
    }
    return { order: existing, replayed: true };
  }
}

function isIdempotencyKeyViolation(error: unknown): boolean {
  const mongoError = error as { code?: number; message?: string };
  return mongoError?.code === 11000 && !!mongoError.message?.includes(IDEMPOTENCY_INDEX_NAME);
}
