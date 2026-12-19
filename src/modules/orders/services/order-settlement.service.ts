import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { TransactionRunner } from '../../../common/database/transaction-runner';
import { NotFoundError } from '../../../common/errors/domain.error';
import { TradeSide } from '../../../common/trading/trade-side.enum';
import { AppConfig } from '../../../config/app.config';
import { Asset } from '../../wallets/asset.enum';
import { WalletService } from '../../wallets/wallet.service';
import { OPEN_ORDER_STATUSES, Order, OrderDocument, OrderStatus } from '../order.schema';
import { reservationOf } from './order-placement.service';

type TerminalStatus = OrderStatus.COMPLETED | OrderStatus.REJECTED | OrderStatus.FAILED;

/**
 * Moves orders between states and applies the matching wallet movements.
 *
 * Every transition to a terminal state is one transaction that first flips the order's status
 * with a compare-and-set (`status` must still be open) and only then touches the wallets.
 * Whoever loses that compare-and-set does nothing, so an order is settled or released exactly
 * once even if the request handler and several recovery workers race on it.
 */
@Injectable()
export class OrderSettlementService {
  private readonly logger = new Logger(OrderSettlementService.name);

  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<Order>,
    private readonly wallets: WalletService,
    private readonly transactions: TransactionRunner,
    private readonly config: AppConfig,
  ) {}

  /** The supplier executed the trade: hand over the reserved funds and credit the proceeds. */
  complete(orderId: Types.ObjectId, supplierTradeId: string): Promise<OrderDocument> {
    return this.finalize(orderId, OrderStatus.COMPLETED, { supplierTradeId }, (order, session) =>
      this.settle(order, session),
    );
  }

  /** The supplier definitively refused the trade: give the reserved funds back. */
  reject(orderId: Types.ObjectId, reason: string): Promise<OrderDocument> {
    return this.finalize(
      orderId,
      OrderStatus.REJECTED,
      { failureReason: reason },
      (order, session) => this.releaseReservation(order, session),
      reason,
    );
  }

  /** The order could not be executed on our side (e.g. it expired): give the funds back. */
  fail(orderId: Types.ObjectId, reason: string): Promise<OrderDocument> {
    return this.finalize(
      orderId,
      OrderStatus.FAILED,
      { failureReason: reason },
      (order, session) => this.releaseReservation(order, session),
      reason,
    );
  }

  /**
   * A supplier call ended without a definitive answer. The reservation stays in place (the
   * trade may have happened) and the order is scheduled for another reconciliation attempt.
   */
  async markUncertain(order: OrderDocument, error: string): Promise<OrderDocument> {
    const now = new Date();
    const nextRecoveryAt = new Date(now.getTime() + this.backoffMs(order.recoveryAttempts));

    const updated =
      // First unknown outcome: record the transition.
      (await this.orderModel.findOneAndUpdate(
        { _id: order._id, status: OrderStatus.RESERVED },
        {
          $set: { status: OrderStatus.UNCERTAIN, lastError: error, nextRecoveryAt },
          $push: { statusHistory: { status: OrderStatus.UNCERTAIN, at: now, reason: error } },
        },
        { returnDocument: 'after' },
      )) ??
      // Still unknown after a retry: only reschedule.
      (await this.orderModel.findOneAndUpdate(
        { _id: order._id, status: OrderStatus.UNCERTAIN },
        { $set: { lastError: error, nextRecoveryAt } },
        { returnDocument: 'after' },
      ));

    return updated ?? this.load(order._id);
  }

  // ---------------------------------------------------------------- internals

  private async finalize(
    orderId: Types.ObjectId,
    status: TerminalStatus,
    fields: Partial<Pick<Order, 'supplierTradeId' | 'failureReason'>>,
    moveFunds: (order: OrderDocument, session: ClientSession) => Promise<void>,
    reason?: string,
  ): Promise<OrderDocument> {
    const finalized = await this.transactions.run(async (session) => {
      const order = await this.orderModel.findOneAndUpdate(
        { _id: orderId, status: { $in: OPEN_ORDER_STATUSES } },
        {
          $set: { status, ...fields },
          $unset: { nextRecoveryAt: '', lastError: '' },
          $push: { statusHistory: { status, at: new Date(), reason } },
        },
        { returnDocument: 'after', session },
      );
      if (!order) return null;
      await moveFunds(order, session);
      return order;
    });
    if (finalized) return finalized;

    // Someone else finalized the order first. Supplier outcomes are stable per reference, so
    // the stored state is expected to match; a mismatch would need a human to look at it.
    const current = await this.load(orderId);
    if (current.status !== status) {
      this.logger.error(
        `Order ${current.id} is already ${current.status}; ignored transition to ${status}`,
      );
    }
    return current;
  }

  private async settle(order: OrderDocument, session: ClientSession): Promise<void> {
    const base = { userId: order.userId, orderId: order._id };
    const paid = reservationOf(order);
    const received =
      order.side === TradeSide.BUY
        ? { asset: Asset.GOLD, amount: order.quantityMg }
        : { asset: Asset.IRR, amount: order.totalRial };

    await this.wallets.settleDebit(
      { ...base, ...paid, description: `Payment for ${order.side} order` },
      session,
    );
    await this.wallets.settleCredit(
      { ...base, ...received, description: `Proceeds of ${order.side} order` },
      session,
    );
  }

  private async releaseReservation(order: OrderDocument, session: ClientSession): Promise<void> {
    await this.wallets.release(
      {
        userId: order.userId,
        orderId: order._id,
        ...reservationOf(order),
        description: `Release for ${order.status.toLowerCase()} ${order.side} order`,
      },
      session,
    );
  }

  private backoffMs(attempts: number): number {
    const { backoffBaseMs, backoffMaxMs } = this.config.recovery;
    return Math.min(backoffBaseMs * 2 ** Math.min(attempts, 20), backoffMaxMs);
  }

  private async load(orderId: Types.ObjectId): Promise<OrderDocument> {
    const order = await this.orderModel.findById(orderId).exec();
    if (!order) throw new NotFoundError('Order', orderId.toHexString());
    return order;
  }
}
