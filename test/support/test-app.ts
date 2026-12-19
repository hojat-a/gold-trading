import { randomUUID } from 'node:crypto';
import { INestApplication, Type } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Connection, Types } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { parseGramsToMg } from '../../src/common/money/money';
import { AppConfig } from '../../src/config/app.config';
import { RecoverySummary } from '../../src/modules/orders/services/order-recovery.service';
import { SeedService } from '../../src/modules/seed/seed.service';
import { MockGoldSupplierService } from '../../src/modules/supplier/mock/mock-gold-supplier.service';
import { MockSupplierMode } from '../../src/modules/supplier/mock/mock-supplier.schemas';
import { Asset } from '../../src/modules/wallets/asset.enum';

export const PRICE_PER_GRAM = 75_000_000n;

type Env = Record<string, string>;

export interface Balances {
  rial: { available: bigint; reserved: bigint };
  goldMg: { available: bigint; reserved: bigint };
}

export interface OrderBody {
  id: string;
  status: string;
  side: string;
  quantityMg: string;
  totalRial: string;
  supplierTradeId?: string;
  failureReason?: string;
  statusHistory: { status: string; reason?: string }[];
}

/** A unique database name, so test files never see each other's data. */
export function uniqueDatabaseUri(): string {
  const url = new URL(process.env.MONGO_URI_TEST as string);
  url.pathname = `/gold_test_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  return url.toString();
}

/** One running application instance plus helpers to drive it the way a client would. */
export class TestApp {
  private constructor(
    readonly app: INestApplication,
    readonly config: AppConfig,
  ) {}

  /**
   * Boots an application. Background recovery is off and its delays are zero by default, so
   * tests decide exactly when recovery runs. Pass `MONGO_URI` to share a database between
   * instances.
   */
  static async create(env: Env = {}): Promise<TestApp> {
    const config = new AppConfig({
      MONGO_URI: uniqueDatabaseUri(),
      GOLD_PRICE_PER_GRAM_RIAL: PRICE_PER_GRAM.toString(),
      SUPPLIER_TIMEOUT_MS: '300',
      RECOVERY_ENABLED: 'false',
      RECOVERY_BACKOFF_BASE_MS: '0',
      RECOVERY_LEASE_MS: '0',
      ...env,
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppConfig)
      .useValue(config)
      .compile();

    const app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.listen(0);
    return new TestApp(app, config);
  }

  get http(): ReturnType<typeof request> {
    return request(this.app.getHttpServer());
  }

  get connection(): Connection {
    return this.app.get<Connection>(getConnectionToken());
  }

  get<T>(type: Type<T>): T {
    return this.app.get(type);
  }

  collection(name: string) {
    return this.connection.collection(name);
  }

  async close({ dropDatabase = true } = {}): Promise<void> {
    if (dropDatabase) await this.connection.dropDatabase();
    await this.app.close();
  }

  /** Removes all data but keeps collections and indexes. */
  async reset(): Promise<void> {
    const collections = await this.connection.db!.collections();
    await Promise.all(collections.map((collection) => collection.deleteMany({})));
  }

  // ------------------------------------------------------------------ actors

  async createUser(funds: { rial?: bigint; grams?: string } = {}): Promise<string> {
    const id = new Types.ObjectId().toHexString();
    await this.get(SeedService).seed([
      {
        id,
        name: `user-${id.slice(-4)}`,
        rial: funds.rial ?? 0n,
        goldMg: parseGramsToMg(funds.grams ?? '0'),
      },
    ]);
    return id;
  }

  placeOrder(
    order: { userId: string; side: 'BUY' | 'SELL'; quantityGrams: string },
    idempotencyKey: string = randomUUID(),
  ): request.Test {
    return this.http.post('/orders').set('Idempotency-Key', idempotencyKey).send(order);
  }

  async getOrder(id: string): Promise<OrderBody> {
    const response = await this.http.get(`/orders/${id}`).expect(200);
    return response.body;
  }

  async balances(userId: string): Promise<Balances> {
    const response = await this.http.get(`/wallets/${userId}`).expect(200);
    const of = (asset: Asset) => {
      const balance = response.body.balances.find((b: { asset: Asset }) => b.asset === asset);
      return { available: BigInt(balance.available), reserved: BigInt(balance.reserved) };
    };
    return { rial: of(Asset.IRR), goldMg: of(Asset.GOLD) };
  }

  async ledger(userId: string): Promise<{ type: string; asset: string; orderId?: string }[]> {
    const response = await this.http.get(`/wallets/${userId}/ledger?limit=200`).expect(200);
    return response.body;
  }

  setSupplier(mode: MockSupplierMode, latencyMs = 0) {
    return this.get(MockGoldSupplierService).setBehaviour({ mode, latencyMs });
  }

  async runRecovery(): Promise<RecoverySummary> {
    const response = await this.http.post('/orders/recovery/run').expect(200);
    return response.body;
  }

  /** Asserts that every wallet balance equals the sum of its ledger entries. */
  async expectBooksToBalance(): Promise<void> {
    const response = await this.http.get('/reconciliation').expect(200);
    expect(response.body.mismatches).toEqual([]);
    expect(response.body.consistent).toBe(true);
  }
}

export async function eventually<T>(
  probe: () => Promise<T>,
  accept: (value: T) => boolean,
  timeoutMs = 10_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (accept(value)) return value;
    if (Date.now() > deadline) throw new Error('Condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
