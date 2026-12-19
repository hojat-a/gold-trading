import { TradeSide } from '../../common/trading/trade-side.enum';

/** Injection token for the gold supplier integration. */
export const GOLD_SUPPLIER = Symbol('GOLD_SUPPLIER');

export enum SupplierTradeStatus {
  EXECUTED = 'EXECUTED',
  REJECTED = 'REJECTED',
}

export interface SupplierTradeRequest {
  /**
   * Caller-chosen unique id of the trade. The supplier executes a reference at most once and
   * answers repeats with the original outcome, which is what makes retries safe.
   */
  reference: string;
  side: TradeSide;
  quantityMg: bigint;
  unitPriceRial: bigint;
  /** The supplier must not execute the trade after this instant. */
  expiresAt: Date;
}

export interface SupplierTrade {
  reference: string;
  /** The supplier's own id for the trade. */
  tradeId: string;
  status: SupplierTradeStatus;
  /** Why the trade was rejected, when it was. */
  reason?: string;
}

/**
 * Thrown when a supplier call ends without a definitive answer (connection failure, timeout).
 * The trade may or may not have been executed; only an inquiry can tell.
 */
export class SupplierUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SupplierUnavailableError';
  }
}

/**
 * Port to the external gold supplier. The order flow depends only on this contract, so a real
 * HTTP integration can replace the mock without changes elsewhere.
 */
export interface GoldSupplier {
  /**
   * Executes a trade, idempotently by `reference`.
   * Resolves with the definitive outcome (EXECUTED or REJECTED), or throws
   * SupplierUnavailableError when the outcome is unknown.
   */
  executeTrade(request: SupplierTradeRequest): Promise<SupplierTrade>;

  /**
   * Looks a trade up by reference. Resolves with `null` when the supplier has never seen it.
   * Throws SupplierUnavailableError when the supplier cannot be reached.
   */
  findTrade(reference: string): Promise<SupplierTrade | null>;
}
