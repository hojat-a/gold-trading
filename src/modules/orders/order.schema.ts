import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { TradeSide } from '../../common/trading/trade-side.enum';

/**
 * Order life cycle:
 *
 *   RESERVED ──► COMPLETED   supplier executed the trade, wallets settled
 *      │   └───► REJECTED    supplier definitively refused, reservation released
 *      ▼
 *   UNCERTAIN ─► COMPLETED / REJECTED   resolved later by inquiry
 *          └───► FAILED      never reached the supplier before expiry, reservation released
 *
 * RESERVED and UNCERTAIN are "open": the user's funds are held and the recovery worker is
 * responsible for driving the order to one of the three terminal states.
 */
export enum OrderStatus {
  /** Funds are reserved; the supplier has not been asked yet or has not answered. */
  RESERVED = 'RESERVED',
  /** A supplier call ended without a definitive answer; the real outcome is unknown. */
  UNCERTAIN = 'UNCERTAIN',
  COMPLETED = 'COMPLETED',
  REJECTED = 'REJECTED',
  FAILED = 'FAILED',
}

export const OPEN_ORDER_STATUSES: readonly OrderStatus[] = [
  OrderStatus.RESERVED,
  OrderStatus.UNCERTAIN,
];

export function isTerminal(status: OrderStatus): boolean {
  return !OPEN_ORDER_STATUSES.includes(status);
}

@Schema({ _id: false })
export class OrderStatusChange {
  @Prop({ type: String, enum: Object.values(OrderStatus), required: true })
  status: OrderStatus;

  @Prop({ type: Date, required: true })
  at: Date;

  @Prop({ type: String })
  reason?: string;
}

const OrderStatusChangeSchema = SchemaFactory.createForClass(OrderStatusChange);

@Schema({ collection: 'orders', timestamps: true, versionKey: false })
export class Order {
  @Prop({ type: Types.ObjectId, required: true })
  userId: Types.ObjectId;

  /** Client-supplied key; unique per user. Makes order creation idempotent. */
  @Prop({ type: String, required: true })
  idempotencyKey: string;

  @Prop({ type: String, enum: Object.values(TradeSide), required: true })
  side: TradeSide;

  /** Gold quantity in milligrams. */
  @Prop({ type: BigInt, required: true })
  quantityMg: bigint;

  /** Price per gram, in Rials, captured when the order was placed. */
  @Prop({ type: BigInt, required: true })
  unitPriceRial: bigint;

  /** Rial value of the order (paid by a buyer, received by a seller). */
  @Prop({ type: BigInt, required: true })
  totalRial: bigint;

  @Prop({ type: String, enum: Object.values(OrderStatus), required: true })
  status: OrderStatus;

  @Prop({ type: [OrderStatusChangeSchema], required: true })
  statusHistory: OrderStatusChange[];

  /** The supplier's id of the executed trade. */
  @Prop({ type: String })
  supplierTradeId?: string;

  /** Why the order was rejected or failed. */
  @Prop({ type: String })
  failureReason?: string;

  /** Last non-definitive supplier error, for diagnostics. */
  @Prop({ type: String })
  lastError?: string;

  /** After this instant the order is no longer sent to the supplier. */
  @Prop({ type: Date, required: true })
  expiresAt: Date;

  /**
   * Only set while the order is open: the earliest time the recovery worker may pick it up.
   * Doubles as a lease, so two workers never process the same order at the same time.
   */
  @Prop({ type: Date })
  nextRecoveryAt?: Date;

  @Prop({ type: Number, required: true, default: 0 })
  recoveryAttempts: number;

  createdAt: Date;
  updatedAt: Date;
}

export type OrderDocument = HydratedDocument<Order>;
export const OrderSchema = SchemaFactory.createForClass(Order);

export const IDEMPOTENCY_INDEX_NAME = 'uniq_user_idempotency_key';

OrderSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true, name: IDEMPOTENCY_INDEX_NAME });
OrderSchema.index({ userId: 1, _id: -1 });
// Work queue of the recovery worker; only open orders carry `nextRecoveryAt`.
OrderSchema.index({ nextRecoveryAt: 1 }, { sparse: true });
