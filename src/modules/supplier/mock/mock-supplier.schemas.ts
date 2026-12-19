import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { TradeSide } from '../../../common/trading/trade-side.enum';
import { SupplierTradeStatus } from '../gold-supplier.port';

/** How the mock supplier reacts to the next execution requests. */
export enum MockSupplierMode {
  /** 1. The trade is executed and confirmed. */
  SUCCESS = 'SUCCESS',
  /** 2. The trade is definitively rejected. */
  REJECT = 'REJECT',
  /** 3. The trade is executed, but the response never reaches the caller. */
  SUCCESS_NO_RESPONSE = 'SUCCESS_NO_RESPONSE',
  /** 4. The connection drops before the trade is executed; inquiries fail as well. */
  DISCONNECT = 'DISCONNECT',
}

/**
 * The supplier's own book of trades. It lives in its own collection, standing in for the
 * supplier's separate system, and is never read by the order flow except through the port.
 */
@Schema({ collection: 'mock_supplier_trades', timestamps: true, versionKey: false })
export class MockSupplierTrade {
  @Prop({ required: true, unique: true })
  reference: string;

  @Prop({ required: true })
  tradeId: string;

  @Prop({ type: String, enum: Object.values(TradeSide), required: true })
  side: TradeSide;

  @Prop({ type: BigInt, required: true })
  quantityMg: bigint;

  @Prop({ type: BigInt, required: true })
  unitPriceRial: bigint;

  @Prop({ type: String, enum: Object.values(SupplierTradeStatus), required: true })
  status: SupplierTradeStatus;

  @Prop({ type: String })
  reason?: string;
}

export const MockSupplierTradeSchema = SchemaFactory.createForClass(MockSupplierTrade);

export const MOCK_SUPPLIER_SETTINGS_ID = 'singleton';

/** Single shared document, so every application instance simulates the same behaviour. */
@Schema({ collection: 'mock_supplier_settings', versionKey: false })
export class MockSupplierSettings {
  @Prop({ type: String })
  _id: string;

  @Prop({ type: String, enum: Object.values(MockSupplierMode), required: true })
  mode: MockSupplierMode;

  /** Artificial delay before the supplier answers, to provoke client-side timeouts. */
  @Prop({ type: Number, required: true, default: 0, min: 0 })
  latencyMs: number;
}

export const MockSupplierSettingsSchema = SchemaFactory.createForClass(MockSupplierSettings);
