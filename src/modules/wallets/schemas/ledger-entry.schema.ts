import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { Asset } from '../asset.enum';

export enum LedgerEntryType {
  /** Funds entering the system (opening balance). */
  DEPOSIT = 'DEPOSIT',
  /** available -> reserved, when an order is placed. */
  RESERVE = 'RESERVE',
  /** reserved -> available, when an order is rejected or fails. */
  RELEASE = 'RELEASE',
  /** Reserved funds leave the wallet when an order completes. */
  SETTLEMENT_DEBIT = 'SETTLEMENT_DEBIT',
  /** Purchased asset / sale proceeds arrive when an order completes. */
  SETTLEMENT_CREDIT = 'SETTLEMENT_CREDIT',
}

/**
 * Append-only record of a single change to one wallet. The sum of all deltas of a wallet must
 * always equal its stored balance; reconciliation verifies exactly that.
 */
@Schema({
  collection: 'ledger_entries',
  timestamps: { createdAt: true, updatedAt: false },
  versionKey: false,
})
export class LedgerEntry {
  @Prop({ type: Types.ObjectId, required: true })
  userId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(Asset), required: true })
  asset: Asset;

  @Prop({ type: String, enum: Object.values(LedgerEntryType), required: true })
  type: LedgerEntryType;

  /** Signed change applied to the available bucket. */
  @Prop({ type: BigInt, required: true })
  availableDelta: bigint;

  /** Signed change applied to the reserved bucket. */
  @Prop({ type: BigInt, required: true })
  reservedDelta: bigint;

  /** Balances right after this entry was applied, for audit trails and statements. */
  @Prop({ type: BigInt, required: true })
  availableAfter: bigint;

  @Prop({ type: BigInt, required: true })
  reservedAfter: bigint;

  /** The order that caused this movement, if any. */
  @Prop({ type: Types.ObjectId })
  orderId?: Types.ObjectId;

  @Prop({ type: String })
  description?: string;

  createdAt: Date;
}

export type LedgerEntryDocument = HydratedDocument<LedgerEntry>;
export const LedgerEntrySchema = SchemaFactory.createForClass(LedgerEntry);

LedgerEntrySchema.index({ userId: 1, asset: 1, _id: -1 });

// Last line of defence against double posting: an order can produce each kind of movement on an
// asset at most once, no matter what the application code does.
LedgerEntrySchema.index(
  { orderId: 1, type: 1, asset: 1 },
  { unique: true, partialFilterExpression: { orderId: { $exists: true } } },
);

// The ledger is append-only.
const rejectMutation = (): never => {
  throw new Error('Ledger entries are immutable');
};
for (const operation of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
] as const) {
  LedgerEntrySchema.pre(operation, rejectMutation);
}
