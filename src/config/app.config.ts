type Env = Record<string, string | undefined>;

/**
 * Typed, validated application configuration.
 * Built once at boot; an invalid environment fails fast instead of surfacing at request time.
 */
export class AppConfig {
  readonly port: number;
  readonly mongoUri: string;
  /** Fixed price of one gram of gold, in Rials. */
  readonly goldPricePerGramRial: bigint;
  readonly order: {
    readonly minQuantityMg: bigint;
    readonly maxQuantityMg: bigint;
    /** An order that is still unresolved after this long is failed and its funds released. */
    readonly ttlMs: number;
  };
  readonly supplier: {
    readonly timeoutMs: number;
  };
  readonly recovery: {
    readonly enabled: boolean;
    readonly intervalMs: number;
    readonly batchSize: number;
    readonly backoffBaseMs: number;
    readonly backoffMaxMs: number;
    /**
     * Lease a worker holds on an order while it talks to the supplier. Also the head start the
     * request handler gets before the recovery worker may pick up a freshly created order.
     */
    readonly leaseMs: number;
  };
  readonly seedOnBoot: boolean;

  constructor(env: Env) {
    this.port = int(env, 'PORT', 3000, { min: 1 });
    this.mongoUri =
      env.MONGO_URI ??
      'mongodb://localhost:27018/gold_trading?replicaSet=rs0&directConnection=true';
    this.goldPricePerGramRial = big(env, 'GOLD_PRICE_PER_GRAM_RIAL', 75_000_000n, { min: 1n });
    this.order = {
      minQuantityMg: big(env, 'ORDER_MIN_QUANTITY_MG', 1n, { min: 1n }),
      maxQuantityMg: big(env, 'ORDER_MAX_QUANTITY_MG', 1_000_000n, { min: 1n }),
      ttlMs: int(env, 'ORDER_TTL_MS', 120_000, { min: 0 }),
    };
    if (this.order.minQuantityMg > this.order.maxQuantityMg) {
      throw new Error('ORDER_MIN_QUANTITY_MG must not exceed ORDER_MAX_QUANTITY_MG');
    }
    const timeoutMs = int(env, 'SUPPLIER_TIMEOUT_MS', 3_000, { min: 1 });
    this.supplier = { timeoutMs };
    this.recovery = {
      enabled: bool(env, 'RECOVERY_ENABLED', true),
      intervalMs: int(env, 'RECOVERY_INTERVAL_MS', 5_000, { min: 100 }),
      batchSize: int(env, 'RECOVERY_BATCH_SIZE', 50, { min: 1 }),
      backoffBaseMs: int(env, 'RECOVERY_BACKOFF_BASE_MS', 2_000, { min: 0 }),
      backoffMaxMs: int(env, 'RECOVERY_BACKOFF_MAX_MS', 60_000, { min: 0 }),
      // Inquiry + execution, each bounded by the supplier timeout, plus slack for DB writes.
      leaseMs: int(env, 'RECOVERY_LEASE_MS', timeoutMs * 2 + 5_000, { min: 0 }),
    };
    this.seedOnBoot = bool(env, 'SEED_ON_BOOT', false);
  }
}

function int(env: Env, key: string, fallback: number, opts: { min: number }): number {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`${key} must be a non-negative integer, got "${raw}"`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < opts.min) {
    throw new Error(`${key} must be an integer >= ${opts.min}, got "${raw}"`);
  }
  return value;
}

function big(env: Env, key: string, fallback: bigint, opts: { min: bigint }): bigint {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`${key} must be a non-negative integer, got "${raw}"`);
  const value = BigInt(raw);
  if (value < opts.min) throw new Error(`${key} must be >= ${opts.min}, got "${raw}"`);
  return value;
}

function bool(env: Env, key: string, fallback: boolean): boolean {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw new Error(`${key} must be "true" or "false", got "${raw}"`);
}
