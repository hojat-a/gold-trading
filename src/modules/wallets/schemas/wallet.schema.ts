import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { Asset } from '../asset.enum';

/**
 * One document per (user, asset). The balance is split in two buckets:
 *  - available: free to spend
 *  - reserved:  held for an order that is not final yet
 *
 * Balances are only ever changed by WalletService through guarded `$inc` updates, each paired
 * with a ledger entry in the same transaction.
 */
@Schema({ collection: 'wallets', timestamps: true, versionKey: false })
export class Wallet {
  @Prop({ type: Types.ObjectId, required: true })
  userId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(Asset), required: true })
  asset: Asset;

  @Prop({ type: BigInt, required: true, default: 0n })
  available: bigint;

  @Prop({ type: BigInt, required: true, default: 0n })
  reserved: bigint;
}

export type WalletDocument = HydratedDocument<Wallet>;
export const WalletSchema = SchemaFactory.createForClass(Wallet);

WalletSchema.index({ userId: 1, asset: 1 }, { unique: true });
