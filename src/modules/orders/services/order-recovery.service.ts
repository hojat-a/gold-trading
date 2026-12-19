import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AppConfig } from '../../../config/app.config';
import { OPEN_ORDER_STATUSES, Order, OrderDocument, OrderStatus } from '../order.schema';
import { OrderExecutionService } from './order-execution.service';

export interface RecoverySummary {
  /** Open orders picked up in this run. */
  processed: number;
  completed: number;
  rejected: number;
  failed: number;
  /** Orders whose outcome is still unknown and that will be retried later. */
  stillOpen: number;
  /** Orders that could not be processed because of an unexpected error. */
  errors: number;
}

/**
 * Drives every order stuck in an open state to a terminal one.
 *
 * It covers all the ways the request handler can stop half-way: process crash or restart,
 * database outage between steps, supplier timeout, lost supplier response. It runs on boot and
 * then periodically, in every application instance.
 *
 * Instances coordinate through the database: an order is claimed by atomically pushing its
 * `nextRecoveryAt` into the future (a lease). If a worker dies while holding a claim, the lease
 * simply expires and another worker takes over. Even a duplicated claim would be harmless,
 * because supplier calls are idempotent and settlement is a compare-and-set.
 */
@Injectable()
export class OrderRecoveryService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OrderRecoveryService.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<RecoverySummary>;

  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<Order>,
    private readonly execution: OrderExecutionService,
    private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.recovery.enabled) return;
    // First pass right away: pick up whatever the previous process left behind.
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.config.recovery.intervalMs);
    this.timer.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    clearInterval(this.timer);
    // Let an in-flight pass finish its current order instead of abandoning it mid-way.
    await this.running?.catch(() => undefined);
  }

  /** Processes the open orders that are currently due. Concurrent calls share one run. */
  runOnce(): Promise<RecoverySummary> {
    this.running ??= this.recover().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async tick(): Promise<void> {
    try {
      const summary = await this.runOnce();
      if (summary.processed > 0) this.logger.log(`Recovery pass: ${JSON.stringify(summary)}`);
    } catch (error) {
      // Typically the database being unreachable; the next tick tries again.
      this.logger.error(`Recovery pass failed: ${(error as Error).message}`);
    }
  }

  private async recover(): Promise<RecoverySummary> {
    const summary: RecoverySummary = {
      processed: 0,
      completed: 0,
      rejected: 0,
      failed: 0,
      stillOpen: 0,
      errors: 0,
    };
    const seen: Types.ObjectId[] = [];

    while (seen.length < this.config.recovery.batchSize) {
      const order = await this.claimNext(seen);
      if (!order) break;
      seen.push(order._id);
      summary.processed++;

      try {
        const resolved = await this.execution.reconcile(order);
        switch (resolved.status) {
          case OrderStatus.COMPLETED:
            summary.completed++;
            break;
          case OrderStatus.REJECTED:
            summary.rejected++;
            break;
          case OrderStatus.FAILED:
            summary.failed++;
            break;
          default:
            summary.stillOpen++;
        }
      } catch (error) {
        // The claim's lease keeps the order out of the queue for a while; it is retried after.
        summary.errors++;
        this.logger.error(`Recovery of order ${order.id} failed: ${(error as Error).message}`);
      }
    }
    return summary;
  }

  /** Atomically takes the most overdue open order, so each order has one worker at a time. */
  private claimNext(exclude: Types.ObjectId[]): Promise<OrderDocument | null> {
    const now = new Date();
    return this.orderModel
      .findOneAndUpdate(
        {
          status: { $in: OPEN_ORDER_STATUSES },
          nextRecoveryAt: { $lte: now },
          _id: { $nin: exclude },
        },
        {
          $set: { nextRecoveryAt: new Date(now.getTime() + this.config.recovery.leaseMs) },
          $inc: { recoveryAttempts: 1 },
        },
        { sort: { nextRecoveryAt: 1 }, returnDocument: 'after' },
      )
      .exec();
  }
}
