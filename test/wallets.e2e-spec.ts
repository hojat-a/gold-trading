import { SeedService } from '../src/modules/seed/seed.service';
import { SEED_USERS } from '../src/modules/seed/seed.data';
import { PRICE_PER_GRAM, TestApp } from './support/test-app';

describe('Wallets, seed and service endpoints', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await TestApp.create();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('shows available and reserved balances per asset', async () => {
    const userId = await t.createUser({ rial: 5_000n, grams: '1.5' });

    const response = await t.http.get(`/wallets/${userId}`).expect(200);

    expect(response.body).toEqual({
      userId,
      balances: [
        { asset: 'GOLD', unit: 'MILLIGRAM', available: '1500', reserved: '0', total: '1500' },
        { asset: 'IRR', unit: 'RIAL', available: '5000', reserved: '0', total: '5000' },
      ],
    });
  });

  it('keeps a history of every balance change, newest first, with running balances', async () => {
    const userId = await t.createUser({ grams: '10' });
    await t.placeOrder({ userId, side: 'SELL', quantityGrams: '1' }).expect(201);

    const gold = await t.http.get(`/wallets/${userId}/ledger?asset=GOLD`).expect(200);

    expect(
      gold.body.map((e: Record<string, string>) => [
        e.type,
        e.availableDelta,
        e.reservedDelta,
        e.availableAfter,
        e.reservedAfter,
      ]),
    ).toEqual([
      ['SETTLEMENT_DEBIT', '0', '-1000', '9000', '0'],
      ['RESERVE', '-1000', '1000', '9000', '1000'],
      ['DEPOSIT', '10000', '0', '10000', '0'],
    ]);

    const page = await t.http.get(`/wallets/${userId}/ledger?limit=1`).expect(200);
    expect(page.body).toHaveLength(1);
    const next = await t.http
      .get(`/wallets/${userId}/ledger?limit=10&before=${page.body[0].id}`)
      .expect(200);
    expect(next.body).toHaveLength(3);
    expect(next.body.map((e: { id: string }) => e.id)).not.toContain(page.body[0].id);
  });

  it('validates wallet requests', async () => {
    await t.http.get('/wallets/not-an-id').expect(400);
    await t.http.get('/wallets/0123456789abcdef01234567').expect(404);
    const userId = await t.createUser();
    await t.http.get(`/wallets/${userId}/ledger?limit=0`).expect(400);
    await t.http.get(`/wallets/${userId}/ledger?asset=USD`).expect(400);
  });

  it('seeds the demo users once, however often it runs', async () => {
    const seed = t.get(SeedService);

    expect(await seed.seed()).toBe(SEED_USERS.length);
    expect(await seed.seed()).toBe(0);
    const [concurrentA, concurrentB] = await Promise.all([seed.seed(), seed.seed()]);
    expect(concurrentA + concurrentB).toBe(0);

    const users = await t.http.get('/users').expect(200);
    expect(users.body.map((user: { id: string }) => user.id)).toEqual(
      SEED_USERS.map((user) => user.id),
    );
    expect(await t.balances(SEED_USERS[0].id)).toEqual({
      rial: { available: SEED_USERS[0].rial, reserved: 0n },
      goldMg: { available: SEED_USERS[0].goldMg, reserved: 0n },
    });
    await t.expectBooksToBalance();
  });

  it('reports health and the fixed price', async () => {
    expect((await t.http.get('/health').expect(200)).body).toEqual({
      status: 'ok',
      database: 'up',
    });
    expect((await t.http.get('/pricing/gold').expect(200)).body).toEqual({
      pricePerGramRial: PRICE_PER_GRAM.toString(),
    });
  });

  it('refuses any attempt to rewrite ledger history through the model', async () => {
    const ledger = t.connection.model('LedgerEntry');
    await expect(ledger.updateMany({}, { $set: { availableDelta: 0n } })).rejects.toThrow(
      /immutable/,
    );
    await expect(ledger.deleteMany({})).rejects.toThrow(/immutable/);
  });
});
