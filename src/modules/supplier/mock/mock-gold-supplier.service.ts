import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  GoldSupplier,
  SupplierTrade,
  SupplierTradeRequest,
  SupplierTradeStatus,
  SupplierUnavailableError,
} from '../gold-supplier.port';
import {
  MOCK_SUPPLIER_SETTINGS_ID,
  MockSupplierMode,
  MockSupplierSettings,
  MockSupplierTrade,
} from './mock-supplier.schemas';

export interface MockSupplierBehaviour {
  mode: MockSupplierMode;
  latencyMs: number;
}

const DEFAULT_BEHAVIOUR: MockSupplierBehaviour = { mode: MockSupplierMode.SUCCESS, latencyMs: 0 };

/**
 * In-process stand-in for the external gold supplier.
 *
 * It keeps its own persistent trade book with a unique reference, so it honours the same
 * contract a real supplier would: at-most-once execution per reference and inquiry by reference.
 */
@Injectable()
export class MockGoldSupplierService implements GoldSupplier {
  constructor(
    @InjectModel(MockSupplierTrade.name) private readonly tradeModel: Model<MockSupplierTrade>,
    @InjectModel(MockSupplierSettings.name)
    private readonly settingsModel: Model<MockSupplierSettings>,
  ) {}

  // ------------------------------------------------------------ GoldSupplier

  async executeTrade(request: SupplierTradeRequest): Promise<SupplierTrade> {
    const { mode, latencyMs } = await this.getBehaviour();
    if (latencyMs > 0) await sleep(latencyMs);

    if (mode === MockSupplierMode.DISCONNECT) {
      throw new SupplierUnavailableError('Connection to the supplier was lost before execution');
    }

    const trade = await this.executeOnce(request, mode);

    if (mode === MockSupplierMode.SUCCESS_NO_RESPONSE) {
      throw new SupplierUnavailableError('The supplier did not respond in time');
    }
    return trade;
  }

  async findTrade(reference: string): Promise<SupplierTrade | null> {
    const { mode } = await this.getBehaviour();
    if (mode === MockSupplierMode.DISCONNECT) {
      throw new SupplierUnavailableError('The supplier is unreachable');
    }
    const trade = await this.tradeModel.findOne({ reference }).lean().exec();
    return trade ? toSupplierTrade(trade) : null;
  }

  // ------------------------------------------------------- simulation control

  async getBehaviour(): Promise<MockSupplierBehaviour> {
    const settings = await this.settingsModel.findById(MOCK_SUPPLIER_SETTINGS_ID).lean().exec();
    return settings ? { mode: settings.mode, latencyMs: settings.latencyMs } : DEFAULT_BEHAVIOUR;
  }

  async setBehaviour(behaviour: Partial<MockSupplierBehaviour>): Promise<MockSupplierBehaviour> {
    const settings = await this.settingsModel
      .findByIdAndUpdate(
        MOCK_SUPPLIER_SETTINGS_ID,
        { $set: behaviour, $setOnInsert: omit(DEFAULT_BEHAVIOUR, behaviour) },
        { new: true, upsert: true, runValidators: true },
      )
      .lean()
      .exec();
    return { mode: settings.mode, latencyMs: settings.latencyMs };
  }

  // ---------------------------------------------------------------- internals

  /**
   * Records the outcome of a reference exactly once. A repeated reference, including one racing
   * with the first attempt, gets the stored outcome back and never a second execution.
   */
  private async executeOnce(
    request: SupplierTradeRequest,
    mode: MockSupplierMode,
  ): Promise<SupplierTrade> {
    const existing = await this.tradeModel.findOne({ reference: request.reference }).lean().exec();
    if (existing) return toSupplierTrade(existing);

    const outcome = decide(request, mode);
    try {
      const created = await this.tradeModel.create({
        reference: request.reference,
        tradeId: randomUUID(),
        side: request.side,
        quantityMg: request.quantityMg,
        unitPriceRial: request.unitPriceRial,
        ...outcome,
      });
      return toSupplierTrade(created);
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const winner = await this.tradeModel.findOne({ reference: request.reference }).lean().exec();
      if (!winner) throw error;
      return toSupplierTrade(winner);
    }
  }
}

function decide(
  request: SupplierTradeRequest,
  mode: MockSupplierMode,
): Pick<SupplierTrade, 'status' | 'reason'> {
  if (request.expiresAt.getTime() <= Date.now()) {
    return { status: SupplierTradeStatus.REJECTED, reason: 'Trade request expired' };
  }
  if (mode === MockSupplierMode.REJECT) {
    return { status: SupplierTradeStatus.REJECTED, reason: 'Rejected by supplier' };
  }
  return { status: SupplierTradeStatus.EXECUTED };
}

function toSupplierTrade(
  trade: Pick<MockSupplierTrade, 'reference' | 'tradeId' | 'status' | 'reason'>,
): SupplierTrade {
  return {
    reference: trade.reference,
    tradeId: trade.tradeId,
    status: trade.status,
    reason: trade.reason ?? undefined,
  };
}

/** Defaults for the fields the caller did not set (Mongo rejects a path in both operators). */
function omit<T extends object>(defaults: T, overrides: Partial<T>): Partial<T> {
  return Object.fromEntries(
    Object.entries(defaults).filter(([key]) => overrides[key as keyof T] === undefined),
  ) as Partial<T>;
}
