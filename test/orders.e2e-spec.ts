import { randomUUID } from 'node:crypto';
import { PRICE_PER_GRAM, TestApp } from './support/test-app';

describe('Orders: buying and selling', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await TestApp.create();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  describe('successful buy', () => {
    it('debits Rials, credits gold and records every movement', async () => {
      const userId = await t.createUser({ rial: 200_000_000n });

      const response = await t
        .placeOrder({ userId, side: 'BUY', quantityGrams: '1.5' })
        .expect(201);

      const cost = (PRICE_PER_GRAM * 3n) / 2n;
      expect(response.body).toMatchObject({
        userId,
        side: 'BUY',
        status: 'COMPLETED',
        quantityGrams: '1.500',
        quantityMg: '1500',
        unitPriceRial: PRICE_PER_GRAM.toString(),
        totalRial: cost.toString(),
      });
      expect(response.body.supplierTradeId).toEqual(expect.any(String));
      expect(response.body.statusHistory.map((h: { status: string }) => h.status)).toEqual([
        'RESERVED',
        'COMPLETED',
      ]);

      expect(await t.balances(userId)).toEqual({
        rial: { available: 200_000_000n - cost, reserved: 0n },
        goldMg: { available: 1500n, reserved: 0n },
      });

      const ledger = await t.ledger(userId);
      const orderEntries = ledger.filter((entry) => entry.orderId === response.body.id);
      expect(orderEntries.map((entry) => `${entry.type}:${entry.asset}`).sort()).toEqual([
        'RESERVE:IRR',
        'SETTLEMENT_CREDIT:GOLD',
        'SETTLEMENT_DEBIT:IRR',
      ]);
      await t.expectBooksToBalance();
    });

    it('can spend the entire balance, to the last Rial', async () => {
      const userId = await t.createUser({ rial: PRICE_PER_GRAM });
      await t.placeOrder({ userId, side: 'BUY', quantityGrams: '1' }).expect(201);
      expect((await t.balances(userId)).rial).toEqual({ available: 0n, reserved: 0n });
    });
  });

  describe('successful sell', () => {
    it('debits gold, credits Rials and records every movement', async () => {
      const userId = await t.createUser({ grams: '10' });

      const response = await t
        .placeOrder({ userId, side: 'SELL', quantityGrams: '2.25' })
        .expect(201);

      const proceeds = (PRICE_PER_GRAM * 2250n) / 1000n;
      expect(response.body).toMatchObject({
        side: 'SELL',
        status: 'COMPLETED',
        totalRial: proceeds.toString(),
      });
      expect(await t.balances(userId)).toEqual({
        rial: { available: proceeds, reserved: 0n },
        goldMg: { available: 7750n, reserved: 0n },
      });

      const ledger = await t.ledger(userId);
      const orderEntries = ledger.filter((entry) => entry.orderId === response.body.id);
      expect(orderEntries.map((entry) => `${entry.type}:${entry.asset}`).sort()).toEqual([
        'RESERVE:GOLD',
        'SETTLEMENT_CREDIT:IRR',
        'SETTLEMENT_DEBIT:GOLD',
      ]);
      await t.expectBooksToBalance();
    });

    it('is readable afterwards and listed for the user', async () => {
      const userId = await t.createUser({ grams: '1' });
      const { body } = await t.placeOrder({ userId, side: 'SELL', quantityGrams: '1' }).expect(201);

      expect(await t.getOrder(body.id)).toMatchObject({ id: body.id, status: 'COMPLETED' });
      const list = await t.http.get(`/orders?userId=${userId}`).expect(200);
      expect(list.body.map((order: { id: string }) => order.id)).toEqual([body.id]);
    });
  });

  describe('insufficient balance', () => {
    it('refuses a buy the user cannot afford and leaves no trace', async () => {
      const userId = await t.createUser({ rial: PRICE_PER_GRAM - 1n });

      const response = await t.placeOrder({ userId, side: 'BUY', quantityGrams: '1' }).expect(422);

      expect(response.body.code).toBe('INSUFFICIENT_BALANCE');
      expect(await t.balances(userId)).toEqual({
        rial: { available: PRICE_PER_GRAM - 1n, reserved: 0n },
        goldMg: { available: 0n, reserved: 0n },
      });
      expect(await t.collection('orders').countDocuments()).toBe(0);
      expect(await t.collection('mock_supplier_trades').countDocuments()).toBe(0);
      expect((await t.ledger(userId)).map((entry) => entry.type)).toEqual(['DEPOSIT']);
    });

    it('refuses a sell of more gold than the user owns', async () => {
      const userId = await t.createUser({ grams: '0.999' });

      const response = await t.placeOrder({ userId, side: 'SELL', quantityGrams: '1' }).expect(422);

      expect(response.body.code).toBe('INSUFFICIENT_BALANCE');
      expect((await t.balances(userId)).goldMg).toEqual({ available: 999n, reserved: 0n });
      expect(await t.collection('orders').countDocuments()).toBe(0);
    });

    it('does not consume the idempotency key of a refused request', async () => {
      const userId = await t.createUser({ grams: '1' });
      const key = randomUUID();
      await t.placeOrder({ userId, side: 'SELL', quantityGrams: '2' }, key).expect(422);
      // Nothing was stored for the refused attempt, so the key is still free to use.
      await t.placeOrder({ userId, side: 'SELL', quantityGrams: '1' }, key).expect(201);
      expect((await t.balances(userId)).goldMg.available).toBe(0n);
    });
  });

  describe('request validation', () => {
    let userId: string;
    beforeEach(async () => {
      userId = await t.createUser({ grams: '10', rial: 1_000_000_000n });
    });

    it.each([
      ['more than 3 decimals', '1.2345'],
      ['negative', '-1'],
      ['zero', '0'],
      ['scientific notation', '1e3'],
      ['not a number', 'abc'],
      ['above the per-order maximum', '1000.001'],
    ])('rejects a quantity that is %s', async (_, quantityGrams) => {
      const response = await t.placeOrder({ userId, side: 'SELL', quantityGrams }).expect(400);
      expect(response.body.code).toBe('VALIDATION_FAILED');
    });

    it('rejects a numeric (non-string) quantity, which could carry float error', async () => {
      await t.http
        .post('/orders')
        .set('Idempotency-Key', randomUUID())
        .send({ userId, side: 'SELL', quantityGrams: 1.5 })
        .expect(400);
    });

    it('rejects an unknown side and unknown fields', async () => {
      await t.placeOrder({ userId, side: 'HOLD' as 'BUY', quantityGrams: '1' }).expect(400);
      await t.http
        .post('/orders')
        .set('Idempotency-Key', randomUUID())
        .send({ userId, side: 'BUY', quantityGrams: '1', totalRial: '1' })
        .expect(400);
    });

    it('requires a well-formed Idempotency-Key header', async () => {
      const order = { userId, side: 'BUY', quantityGrams: '1' };
      await t.http.post('/orders').send(order).expect(400);
      await t.http.post('/orders').set('Idempotency-Key', 'short').send(order).expect(400);
    });

    it('answers 404 for a user without wallets and for an unknown order', async () => {
      const stranger = '0123456789abcdef01234567';
      const response = await t
        .placeOrder({ userId: stranger, side: 'BUY', quantityGrams: '1' })
        .expect(404);
      expect(response.body.code).toBe('WALLET_NOT_FOUND');
      await t.http.get(`/orders/${stranger}`).expect(404);
      await t.http.get('/orders/not-an-id').expect(400);
    });

    it('does nothing for any rejected request', async () => {
      await t.placeOrder({ userId, side: 'SELL', quantityGrams: '0' }).expect(400);
      expect(await t.collection('orders').countDocuments()).toBe(0);
      await t.expectBooksToBalance();
    });
  });

  describe('duplicate requests', () => {
    it('returns the original order and trades only once when a request is repeated', async () => {
      const userId = await t.createUser({ grams: '10' });
      const key = randomUUID();
      const order = { userId, side: 'SELL' as const, quantityGrams: '1' };

      const first = await t.placeOrder(order, key).expect(201);
      const second = await t.placeOrder(order, key).expect(200);
      const third = await t.placeOrder(order, key).expect(200);

      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(second.body.id).toBe(first.body.id);
      expect(third.body).toEqual(first.body);

      expect(await t.balances(userId)).toEqual({
        rial: { available: PRICE_PER_GRAM, reserved: 0n },
        goldMg: { available: 9000n, reserved: 0n },
      });
      expect(await t.collection('orders').countDocuments()).toBe(1);
      expect(await t.collection('mock_supplier_trades').countDocuments()).toBe(1);
      await t.expectBooksToBalance();
    });

    it('refuses a key that is reused for a different order', async () => {
      const userId = await t.createUser({ grams: '10' });
      const key = randomUUID();
      await t.placeOrder({ userId, side: 'SELL', quantityGrams: '1' }, key).expect(201);

      const response = await t
        .placeOrder({ userId, side: 'SELL', quantityGrams: '2' }, key)
        .expect(409);

      expect(response.body.code).toBe('IDEMPOTENCY_KEY_CONFLICT');
      expect((await t.balances(userId)).goldMg.available).toBe(9000n);
    });

    it('scopes keys per user', async () => {
      const [alice, bob] = await Promise.all([
        t.createUser({ grams: '1' }),
        t.createUser({ grams: '1' }),
      ]);
      const key = randomUUID();
      const a = await t.placeOrder({ userId: alice, side: 'SELL', quantityGrams: '1' }, key);
      const b = await t.placeOrder({ userId: bob, side: 'SELL', quantityGrams: '1' }, key);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(a.body.id).not.toBe(b.body.id);
    });
  });
});
