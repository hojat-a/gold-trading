import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { NotFoundError } from '../../common/errors/domain.error';
import { Order, OrderDocument } from './order.schema';
import { OrderExecutionService } from './services/order-execution.service';
import {
  OrderPlacementService,
  PlaceOrderCommand,
  PlacementResult,
} from './services/order-placement.service';

/** Application-level entry point of the order use cases. */
@Injectable()
export class OrdersService {
  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<Order>,
    private readonly placement: OrderPlacementService,
    private readonly execution: OrderExecutionService,
  ) {}

  /**
   * Places an order and tries to complete it with the supplier right away.
   *
   * The two steps are deliberately not one transaction: a database transaction cannot span a
   * call to an external system. Instead step 1 durably reserves the funds, and whatever happens
   * afterwards (crash, timeout, outage) leaves an open order that the recovery worker finishes.
   */
  async create(command: PlaceOrderCommand): Promise<PlacementResult> {
    const placed = await this.placement.place(command);
    // A replayed request must not trigger a second execution; it just reports the order.
    if (placed.replayed) return placed;
    return { order: await this.execution.submit(placed.order), replayed: false };
  }

  async getById(orderId: Types.ObjectId): Promise<OrderDocument> {
    const order = await this.orderModel.findById(orderId).exec();
    if (!order) throw new NotFoundError('Order', orderId.toHexString());
    return order;
  }

  listByUser(userId: Types.ObjectId, limit: number): Promise<OrderDocument[]> {
    return this.orderModel.find({ userId }).sort({ _id: -1 }).limit(limit).exec();
  }
}
