import { randomUUID } from 'node:crypto';
import { PRICE_PER_GRAM, TestApp, uniqueDatabaseUri } from './support/test-app';

describe('Concurrency', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await TestApp.create();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('sells exactly 10 grams when 100 one-gram sell orders race for 10 grams', async () => {
    const userId = await t.createUser({ grams: '10' });

    const responses = await Promise.all(
      Array.from({ length: 100 }, () => t.placeOrder({ userId, side: 'SELL', quantityGrams: '1' })),
    );

    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(10);
    expect(statuses.filter((status) => status === 422)).toHaveLength(90);
    expect(
      responses.filter((r) => r.status === 201).every((r) => r.body.status === 'COMPLETED'),
    ).toBe(true);

    expect(await t.balances(userId)).toEqual({
      rial: { available: PRICE_PER_GRAM * 10n, reserved: 0n },
      goldMg: { available: 0n, reserved: 0n },
    });
    expect(await t.collection('orders').countDocuments()).toBe(10);
    expect(await t.collection('mock_supplier_trades').countDocuments()).toBe(10);
    await t.expectBooksToBalance();
  });

  it('never overspends Rials when buy orders race', async () => {
    // Enough for 3 one-gram buys, plus change that is not enough for a 4th.
    const userId = await t.createUser({ rial: PRICE_PER_GRAM * 3n + 1n });

    const responses = await Promise.all(
      Array.from({ length: 30 }, () => t.placeOrder({ userId, side: 'BUY', quantityGrams: '1' })),
    );

    expect(responses.filter((response) => response.status === 201)).toHaveLength(3);
    expect(responses.filter((response) => response.status === 422)).toHaveLength(27);
    expect(await t.balances(userId)).toEqual({
      rial: { available: 1n, reserved: 0n },
      goldMg: { available: 3000n, reserved: 0n },
    });
    await t.expectBooksToBalance();
  });

  it('executes once when many requests with the same idempotency key arrive together', async () => {
    const userId = await t.createUser({ grams: '10' });
    const key = randomUUID();

    const responses = await Promise.all(
      Array.from({ length: 25 }, () =>
        t.placeOrder({ userId, side: 'SELL', quantityGrams: '1' }, key),
      ),
    );

    // Every caller gets the same order back; none of them sees an error.
    expect(responses.every((response) => [200, 201, 202].includes(response.status))).toBe(true);
    expect(new Set(responses.map((response) => response.body.id)).size).toBe(1);

    expect(await t.collection('orders').countDocuments()).toBe(1);
    expect(await t.collection('mock_supplier_trades').countDocuments()).toBe(1);
    expect((await t.getOrder(responses[0].body.id)).status).toBe('COMPLETED');
    expect(await t.balances(userId)).toEqual({
      rial: { available: PRICE_PER_GRAM, reserved: 0n },
      goldMg: { available: 9000n, reserved: 0n },
    });
    await t.expectBooksToBalance();
  });

  it('keeps users isolated from each other under load', async () => {
    const users = await Promise.all(
      Array.from({ length: 5 }, () => t.createUser({ grams: '2', rial: PRICE_PER_GRAM })),
    );

    await Promise.all(
      users.flatMap((userId) => [
        ...Array.from({ length: 6 }, () =>
          t.placeOrder({ userId, side: 'SELL', quantityGrams: '1' }),
        ),
        ...Array.from({ length: 6 }, () =>
          t.placeOrder({ userId, side: 'BUY', quantityGrams: '1' }),
        ),
      ]),
    );

    for (const userId of users) {
      const { rial, goldMg } = await t.balances(userId);
      expect(rial.reserved).toBe(0n);
      expect(goldMg.reserved).toBe(0n);
      // Every trade is exactly one gram at one price, so total wealth is conserved.
      expect(rial.available + (goldMg.available / 1000n) * PRICE_PER_GRAM).toBe(
        PRICE_PER_GRAM * 3n,
      );
    }
    await t.expectBooksToBalance();
  });

  describe('with several backend instances on one database', () => {
    let instances: TestApp[];

    beforeAll(async () => {
      const MONGO_URI = uniqueDatabaseUri();
      instances = await Promise.all([
        TestApp.create({ MONGO_URI }),
        TestApp.create({ MONGO_URI }),
        TestApp.create({ MONGO_URI }),
      ]);
    });
    afterAll(async () => {
      const [first, ...others] = instances;
      await Promise.all(others.map((instance) => instance.close({ dropDatabase: false })));
      await first.close();
    });

    it('still sells exactly 10 of 100 racing one-gram orders', async () => {
      const [a] = instances;
      const userId = await a.createUser({ grams: '10' });

      const responses = await Promise.all(
        Array.from({ length: 100 }, (_, i) =>
          instances[i % instances.length].placeOrder({ userId, side: 'SELL', quantityGrams: '1' }),
        ),
      );

      expect(responses.filter((response) => response.status === 201)).toHaveLength(10);
      expect(responses.filter((response) => response.status === 422)).toHaveLength(90);
      expect(await a.balances(userId)).toEqual({
        rial: { available: PRICE_PER_GRAM * 10n, reserved: 0n },
        goldMg: { available: 0n, reserved: 0n },
      });
      await a.expectBooksToBalance();
    });

    it('executes a shared idempotency key once across instances', async () => {
      const [a] = instances;
      const userId = await a.createUser({ grams: '10' });
      const key = randomUUID();

      const responses = await Promise.all(
        Array.from({ length: 30 }, (_, i) =>
          instances[i % instances.length].placeOrder(
            { userId, side: 'SELL', quantityGrams: '1' },
            key,
          ),
        ),
      );

      expect(new Set(responses.map((response) => response.body.id)).size).toBe(1);
      expect(await a.collection('orders').countDocuments({ idempotencyKey: key })).toBe(1);
      expect((await a.balances(userId)).goldMg).toEqual({ available: 9000n, reserved: 0n });
      await a.expectBooksToBalance();
    });
  });
});
