import { Inject, Injectable, Logger } from '@nestjs/common';
import { withTimeout } from '../../../common/async/with-timeout';
import { AppConfig } from '../../../config/app.config';
import {
  GOLD_SUPPLIER,
  GoldSupplier,
  SupplierTrade,
  SupplierTradeStatus,
} from '../../supplier/gold-supplier.port';
import { OrderDocument } from '../order.schema';
import { OrderSettlementService } from './order-settlement.service';

/**
 * Step 2 of the order flow: get a definitive answer from the supplier and act on it.
 *
 * The order id is the supplier reference. Because the supplier executes a reference at most
 * once, sending the same order again after an unknown outcome can never trade twice.
 */
@Injectable()
export class OrderExecutionService {
  private readonly logger = new Logger(OrderExecutionService.name);

  constructor(
    @Inject(GOLD_SUPPLIER) private readonly supplier: GoldSupplier,
    private readonly settlement: OrderSettlementService,
    private readonly config: AppConfig,
  ) {}

  /** Sends an open order to the supplier and applies the outcome. */
  async submit(order: OrderDocument): Promise<OrderDocument> {
    let trade: SupplierTrade;
    try {
      trade = await withTimeout(
        this.supplier.executeTrade({
          reference: order.id,
          side: order.side,
          quantityMg: order.quantityMg,
          unitPriceRial: order.unitPriceRial,
          expiresAt: order.expiresAt,
        }),
        this.config.supplier.timeoutMs,
        'Supplier trade execution',
      );
    } catch (error) {
      // Connection failure or timeout: the trade may or may not have gone through. Keep the
      // funds reserved and let reconciliation find out.
      return this.unknownOutcome(order, error);
    }
    return this.apply(order, trade);
  }

  /**
   * Resolves an open order whose fate is unknown (crash, timeout, lost response) by asking the
   * supplier what actually happened.
   */
  async reconcile(order: OrderDocument): Promise<OrderDocument> {
    let trade: SupplierTrade | null;
    try {
      trade = await withTimeout(
        this.supplier.findTrade(order.id),
        this.config.supplier.timeoutMs,
        'Supplier trade inquiry',
      );
    } catch (error) {
      return this.unknownOutcome(order, error);
    }

    if (trade) return this.apply(order, trade);

    // The supplier never saw the order. It refuses anything past `expiresAt`, so once that has
    // passed the trade can no longer happen and the reservation is safe to release.
    if (order.expiresAt.getTime() <= Date.now()) {
      return this.settlement.fail(order._id, 'Order expired before reaching the supplier');
    }
    return this.submit(order);
  }

  private apply(order: OrderDocument, trade: SupplierTrade): Promise<OrderDocument> {
    switch (trade.status) {
      case SupplierTradeStatus.EXECUTED:
        return this.settlement.complete(order._id, trade.tradeId);
      case SupplierTradeStatus.REJECTED:
        return this.settlement.reject(order._id, trade.reason ?? 'Rejected by supplier');
    }
  }

  private unknownOutcome(order: OrderDocument, error: unknown): Promise<OrderDocument> {
    const message = error instanceof Error ? error.message : String(error);
    this.logger.warn(`Order ${order.id}: supplier outcome unknown (${message})`);
    return this.settlement.markUncertain(order, message);
  }
}
