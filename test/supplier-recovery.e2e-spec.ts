import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Types } from 'mongoose';
import { TradeSide } from '../src/common/trading/trade-side.enum';
import { OrderPlacementService } from '../src/modules/orders/services/order-placement.service';
import { OrderRecoveryService } from '../src/modules/orders/services/order-recovery.service';
import { OrderSettlementService } from '../src/modules/orders/services/order-settlement.service';
import { SupplierTradeStatus } from '../src/modules/supplier/gold-supplier.port';
import { MockGoldSupplierService } from '../src/modules/supplier/mock/mock-gold-supplier.service';
import { MockSupplierMode } from '../src/modules/supplier/mock/mock-supplier.schemas';
import { eventually, PRICE_PER_GRAM, TestApp, uniqueDatabaseUri } from './support/test-app';

describe('Supplier failures and recovery', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await TestApp.create();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  describe('definitive rejection', () => {
    it('rejects a sell and returns the reserved gold', async () => {
      const userId = await t.createUser({ grams: '10' });
      await t.setSupplier(MockSupplierMode.REJECT);

      const { body } = await t.placeOrder({ userId, side: 'SELL', quantityGrams: '4' }).expect(201);

      expect(body).toMatchObject({ status: 'REJECTED', failureReason: 'Rejected by supplier' });
      expect(await t.balances(userId)).toEqual({
        rial: { available: 0n, reserved: 0n },
        goldMg: { available: 10_000n, reserved: 0n },
      });
      const entries = (await t.ledger(userId)).filter((entry) => entry.orderId === body.id);
      expect(entries.map((entry) => entry.type).sort()).toEqual(['RELEASE', 'RESERVE']);
      await t.expectBooksToBalance();
    });

    it('rejects a buy and returns the reserved Rials', async () => {
      const userId = await t.createUser({ rial: PRICE_PER_GRAM * 2n });
      await t.setSupplier(MockSupplierMode.REJECT);

      const { body } = await t.placeOrder({ userId, side: 'BUY', quantityGrams: '2' }).expect(201);

      expect(body.status).toBe('REJECTED');
      expect(await t.balances(userId)).toEqual({
        rial: { available: PRICE_PER_GRAM * 2n, reserved: 0n },
        goldMg: { available: 0n, reserved: 0n },
      });
    });

    it('stays rejected: a later recovery pass or supplier change does not revive it', async () => {
      const userId = await t.createUser({ grams: '1' });
      await t.setSupplier(MockSupplierMode.REJECT);
      const key = randomUUID();
      const order = { userId, side: 'SELL' as const, quantityGrams: '1' };
      const { body } = await t.placeOrder(order, key).expect(201);

      await t.setSupplier(MockSupplierMode.SUCCESS);
      expect((await t.runRecovery()).processed).toBe(0);
      const replay = await t.placeOrder(order, key).expect(200);

      expect(replay.body.status).toBe('REJECTED');
      expect((await t.getOrder(body.id)).status).toBe('REJECTED');
      expect((await t.balances(userId)).goldMg.available).toBe(1000n);
    });
  });

  describe('trade executed by the supplier but the response is lost', () => {
    it('keeps funds reserved, then completes the order exactly once after inquiry', async () => {
      const userId = await t.createUser({ grams: '10' });
      await t.setSupplier(MockSupplierMode.SUCCESS_NO_RESPONSE);

      const { body } = await t.placeOrder({ userId, side: 'SELL', quantityGrams: '3' }).expect(202);

      // Outcome unknown: the gold must be neither spendable nor gone.
      expect(body.status).toBe('UNCERTAIN');
      expect(await t.balances(userId)).toEqual({
        rial: { available: 0n, reserved: 0n },
        goldMg: { available: 7000n, reserved: 3000n },
      });
      await t.expectBooksToBalance();

      expect(await t.runRecovery()).toMatchObject({ processed: 1, completed: 1 });

      const recovered = await t.getOrder(body.id);
      expect(recovered.status).toBe('COMPLETED');
      expect(recovered.statusHistory.map((h) => h.status)).toEqual([
        'RESERVED',
        'UNCERTAIN',
        'COMPLETED',
      ]);
      expect(await t.balances(userId)).toEqual({
        rial: { available: PRICE_PER_GRAM * 3n, reserved: 0n },
        goldMg: { available: 7000n, reserved: 0n },
      });

      // Further passes find nothing to do and change nothing.
      expect((await t.runRecovery()).processed).toBe(0);
      expect((await t.balances(userId)).rial.available).toBe(PRICE_PER_GRAM * 3n);
      expect(await t.collection('mock_supplier_trades').countDocuments()).toBe(1);
      await t.expectBooksToBalance();
    });

    it('does not trade again when the client retries while the outcome is unknown', async () => {
      const userId = await t.createUser({ rial: PRICE_PER_GRAM * 5n });
      await t.setSupplier(MockSupplierMode.SUCCESS_NO_RESPONSE);
      const key = randomUUID();
      const order = { userId, side: 'BUY' as const, quantityGrams: '1' };

      const first = await t.placeOrder(order, key).expect(202);
      const retry = await t.placeOrder(order, key).expect(200);

      expect(retry.body).toMatchObject({ id: first.body.id, status: 'UNCERTAIN' });
      expect((await t.balances(userId)).rial).toEqual({
        available: PRICE_PER_GRAM * 4n,
        reserved: PRICE_PER_GRAM,
      });
      expect(await t.collection('mock_supplier_trades').countDocuments()).toBe(1);

      await t.runRecovery();
      expect(await t.balances(userId)).toEqual({
        rial: { available: PRICE_PER_GRAM * 4n, reserved: 0n },
        goldMg: { available: 1000n, reserved: 0n },
      });
    });
  });

  describe('connection lost before the trade is executed', () => {
    it('stays unresolved while the supplier is down and completes once it is back', async () => {
      const userId = await t.createUser({ rial: PRICE_PER_GRAM * 2n });
      await t.setSupplier(MockSupplierMode.DISCONNECT);

      const { body } = await t.placeOrder({ userId, side: 'BUY', quantityGrams: '2' }).expect(202);
      expect(body.status).toBe('UNCERTAIN');
      expect(await t.collection('mock_supplier_trades').countDocuments()).toBe(0);

      // Still down: the inquiry fails too, so nothing may be assumed.
      expect(await t.runRecovery()).toMatchObject({ processed: 1, stillOpen: 1 });
      expect((await t.getOrder(body.id)).status).toBe('UNCERTAIN');
      expect((await t.balances(userId)).rial).toEqual({
        available: 0n,
        reserved: PRICE_PER_GRAM * 2n,
      });

      // Back up: the supplier has never seen the order, so it is submitted again.
      await t.setSupplier(MockSupplierMode.SUCCESS);
      expect(await t.runRecovery()).toMatchObject({ processed: 1, completed: 1 });

      expect((await t.getOrder(body.id)).status).toBe('COMPLETED');
      expect(await t.balances(userId)).toEqual({
        rial: { available: 0n, reserved: 0n },
        goldMg: { available: 2000n, reserved: 0n },
      });
      await t.expectBooksToBalance();
    });

    it('releases the funds if the supplier rejects the order once it is back', async () => {
      const userId = await t.createUser({ grams: '5' });
      await t.setSupplier(MockSupplierMode.DISCONNECT);
      const { body } = await t.placeOrder({ userId, side: 'SELL', quantityGrams: '5' }).expect(202);

      await t.setSupplier(MockSupplierMode.REJECT);
      expect(await t.runRecovery()).toMatchObject({ processed: 1, rejected: 1 });

      expect((await t.getOrder(body.id)).status).toBe('REJECTED');
      expect((await t.balances(userId)).goldMg).toEqual({ available: 5000n, reserved: 0n });
      await t.expectBooksToBalance();
    });

    it('fails an order that expired without ever reaching the supplier', async () => {
      const userId = await t.createUser({ grams: '5' });
      await t.setSupplier(MockSupplierMode.DISCONNECT);
      const { body } = await t.placeOrder({ userId, side: 'SELL', quantityGrams: '5' }).expect(202);

      await t
        .collection('orders')
        .updateOne({ _id: new Types.ObjectId(body.id) }, { $set: { expiresAt: new Date(0) } });
      await t.setSupplier(MockSupplierMode.SUCCESS);
      expect(await t.runRecovery()).toMatchObject({ processed: 1, failed: 1 });

      const failed = await t.getOrder(body.id);
      expect(failed.status).toBe('FAILED');
      expect(failed.failureReason).toMatch(/expired/i);
      expect((await t.balances(userId)).goldMg).toEqual({ available: 5000n, reserved: 0n });
      // It was never sent, and can no longer be.
      expect(await t.collection('mock_supplier_trades').countDocuments()).toBe(0);
      await t.expectBooksToBalance();
    });
  });

  describe('supplier timeout', () => {
    it('treats a slow supplier as an unknown outcome and resolves it later', async () => {
      const userId = await t.createUser({ grams: '1' });
      // The supplier answers after 800ms; the client gives up after 300ms.
      await t.setSupplier(MockSupplierMode.SUCCESS, 800);

      const startedAt = Date.now();
      const { body } = await t.placeOrder({ userId, side: 'SELL', quantityGrams: '1' }).expect(202);

      expect(Date.now() - startedAt).toBeLessThan(750);
      expect(body.status).toBe('UNCERTAIN');
      expect(body.statusHistory[1].reason).toMatch(/timed out/);
      expect((await t.balances(userId)).goldMg).toEqual({ available: 0n, reserved: 1000n });

      // The abandoned call still lands on the supplier's side.
      await eventually(
        () => t.collection('mock_supplier_trades').countDocuments(),
        (count) => count === 1,
      );
      await t.setSupplier(MockSupplierMode.SUCCESS, 0);
      expect(await t.runRecovery()).toMatchObject({ processed: 1, completed: 1 });

      expect(await t.balances(userId)).toEqual({
        rial: { available: PRICE_PER_GRAM, reserved: 0n },
        goldMg: { available: 0n, reserved: 0n },
      });
      await t.expectBooksToBalance();
    });

    it('is safe when recovery resubmits while the first call is still in flight', async () => {
      const userId = await t.createUser({ grams: '1' });
      await t.setSupplier(MockSupplierMode.SUCCESS, 800);
      const { body } = await t.placeOrder({ userId, side: 'SELL', quantityGrams: '1' }).expect(202);

      // Recover immediately: the supplier has not recorded the slow first call yet.
      await t.setSupplier(MockSupplierMode.SUCCESS, 0);
      await t.runRecovery();
      await sleep(900);
      await t.runRecovery();

      expect((await t.getOrder(body.id)).status).toBe('COMPLETED');
      expect(await t.collection('mock_supplier_trades').countDocuments()).toBe(1);
      expect(await t.balances(userId)).toEqual({
        rial: { available: PRICE_PER_GRAM, reserved: 0n },
        goldMg: { available: 0n, reserved: 0n },
      });
      await t.expectBooksToBalance();
    });
  });

  describe('process stopped in the middle of an order', () => {
    /** Runs only the first step of the flow, as if the process died right after it. */
    const placeWithoutExecuting = (userId: string, side: TradeSide, grams: bigint) =>
      t.get(OrderPlacementService).place({
        userId: new Types.ObjectId(userId),
        idempotencyKey: randomUUID(),
        side,
        quantityMg: grams * 1000n,
      });

    it('finishes an order that was reserved but never sent to the supplier', async () => {
      const userId = await t.createUser({ rial: PRICE_PER_GRAM * 3n });
      const { order } = await placeWithoutExecuting(userId, TradeSide.BUY, 3n);

      expect(order.status).toBe('RESERVED');
      expect((await t.balances(userId)).rial).toEqual({
        available: 0n,
        reserved: PRICE_PER_GRAM * 3n,
      });

      expect(await t.runRecovery()).toMatchObject({ processed: 1, completed: 1 });

      expect((await t.getOrder(order.id)).status).toBe('COMPLETED');
      expect(await t.balances(userId)).toEqual({
        rial: { available: 0n, reserved: 0n },
        goldMg: { available: 3000n, reserved: 0n },
      });
      await t.expectBooksToBalance();
    });

    it('recovers when the database drops right after the supplier executed the trade', async () => {
      const userId = await t.createUser({ grams: '2' });
      const key = randomUUID();
      const order = { userId, side: 'SELL' as const, quantityGrams: '2' };
      const outage = Object.assign(new Error('connection closed'), { name: 'MongoNetworkError' });
      const settle = jest
        .spyOn(t.get(OrderSettlementService), 'complete')
        .mockRejectedValueOnce(outage);

      // The supplier traded, but the settlement could not be written.
      const failed = await t.placeOrder(order, key).expect(503);
      expect(failed.body.code).toBe('DATABASE_UNAVAILABLE');
      expect(failed.headers['retry-after']).toBeDefined();
      expect(await t.collection('mock_supplier_trades').countDocuments()).toBe(1);
      expect((await t.balances(userId)).goldMg).toEqual({ available: 0n, reserved: 2000n });

      // The client retries with the same key: no second order, no second trade.
      const retry = await t.placeOrder(order, key).expect(200);
      expect(retry.body.status).toBe('RESERVED');

      expect(await t.runRecovery()).toMatchObject({ processed: 1, completed: 1 });
      expect(settle).toHaveBeenCalledTimes(2);
      expect(await t.collection('mock_supplier_trades').countDocuments()).toBe(1);
      expect(await t.balances(userId)).toEqual({
        rial: { available: PRICE_PER_GRAM * 2n, reserved: 0n },
        goldMg: { available: 0n, reserved: 0n },
      });
      await t.expectBooksToBalance();
      settle.mockRestore();
    });

    it('settles exactly once when several workers recover the same orders at once', async () => {
      const MONGO_URI = uniqueDatabaseUri();
      const workers = await Promise.all([
        TestApp.create({ MONGO_URI }),
        TestApp.create({ MONGO_URI }),
        TestApp.create({ MONGO_URI }),
      ]);
      try {
        const [a] = workers;
        const userId = await a.createUser({ grams: '20' });
        await a.setSupplier(MockSupplierMode.SUCCESS_NO_RESPONSE);
        await Promise.all(
          Array.from({ length: 20 }, () =>
            a.placeOrder({ userId, side: 'SELL', quantityGrams: '1' }).expect(202),
          ),
        );
        expect((await a.balances(userId)).goldMg).toEqual({ available: 0n, reserved: 20_000n });

        const summaries = await Promise.all(
          workers.flatMap((worker) => [
            worker.get(OrderRecoveryService).runOnce(),
            worker.runRecovery(),
          ]),
        );

        expect(await a.collection('orders').countDocuments({ status: 'COMPLETED' })).toBe(20);
        expect(summaries.every((summary) => summary.errors === 0)).toBe(true);
        expect(await a.balances(userId)).toEqual({
          rial: { available: PRICE_PER_GRAM * 20n, reserved: 0n },
          goldMg: { available: 0n, reserved: 0n },
        });
        await a.expectBooksToBalance();
      } finally {
        const [first, ...others] = workers;
        await Promise.all(others.map((worker) => worker.close({ dropDatabase: false })));
        await first.close();
      }
    });

    it('resolves pending orders by itself when the application starts again', async () => {
      const MONGO_URI = uniqueDatabaseUri();
      const before = await TestApp.create({ MONGO_URI });
      const userId = await before.createUser({ grams: '2' });

      // One order died after reservation, another after the supplier had executed it.
      const reserved = await before.get(OrderPlacementService).place({
        userId: new Types.ObjectId(userId),
        idempotencyKey: randomUUID(),
        side: TradeSide.SELL,
        quantityMg: 1000n,
      });
      await before.setSupplier(MockSupplierMode.SUCCESS_NO_RESPONSE);
      const uncertain = await before
        .placeOrder({ userId, side: 'SELL', quantityGrams: '1' })
        .expect(202);
      await before.setSupplier(MockSupplierMode.SUCCESS);
      await before.close({ dropDatabase: false });

      // Restart with the background worker enabled, and touch nothing.
      const after = await TestApp.create({
        MONGO_URI,
        RECOVERY_ENABLED: 'true',
        RECOVERY_INTERVAL_MS: '100',
      });
      try {
        await eventually(
          () => after.collection('orders').countDocuments({ status: 'COMPLETED' }),
          (count) => count === 2,
        );
        expect((await after.getOrder(reserved.order.id)).status).toBe('COMPLETED');
        expect((await after.getOrder(uncertain.body.id)).status).toBe('COMPLETED');
        expect(await after.balances(userId)).toEqual({
          rial: { available: PRICE_PER_GRAM * 2n, reserved: 0n },
          goldMg: { available: 0n, reserved: 0n },
        });
        await after.expectBooksToBalance();
      } finally {
        await after.close();
      }
    });

    it('leaves an order alone while another worker still holds its lease', async () => {
      const leased = await TestApp.create({ RECOVERY_LEASE_MS: '60000' });
      try {
        const userId = await leased.createUser({ grams: '1' });
        await leased.get(OrderPlacementService).place({
          userId: new Types.ObjectId(userId),
          idempotencyKey: randomUUID(),
          side: TradeSide.SELL,
          quantityMg: 1000n,
        });
        // Freshly placed orders belong to the request handler for the lease duration.
        expect((await leased.runRecovery()).processed).toBe(0);
      } finally {
        await leased.close();
      }
    });
  });

  describe('mock supplier contract', () => {
    const request = (reference: string) => ({
      reference,
      side: TradeSide.BUY,
      quantityMg: 1000n,
      unitPriceRial: PRICE_PER_GRAM,
      expiresAt: new Date(Date.now() + 60_000),
    });

    it('executes a reference once, even under concurrent duplicates', async () => {
      const supplier = t.get(MockGoldSupplierService);
      const reference = randomUUID();

      const trades = await Promise.all(
        Array.from({ length: 20 }, () => supplier.executeTrade(request(reference))),
      );

      expect(new Set(trades.map((trade) => trade.tradeId)).size).toBe(1);
      expect(await t.collection('mock_supplier_trades').countDocuments({ reference })).toBe(1);
    });

    it('answers a repeated reference with the original outcome, whatever the current mode', async () => {
      const supplier = t.get(MockGoldSupplierService);
      const reference = randomUUID();
      await t.setSupplier(MockSupplierMode.REJECT);
      const first = await supplier.executeTrade(request(reference));

      await t.setSupplier(MockSupplierMode.SUCCESS);
      const second = await supplier.executeTrade(request(reference));

      expect(first.status).toBe(SupplierTradeStatus.REJECTED);
      expect(second).toEqual(first);
    });

    it('refuses to execute an expired request', async () => {
      const supplier = t.get(MockGoldSupplierService);
      const trade = await supplier.executeTrade({
        ...request(randomUUID()),
        expiresAt: new Date(Date.now() - 1),
      });
      expect(trade).toMatchObject({ status: 'REJECTED', reason: 'Trade request expired' });
    });

    it('supports inquiry by reference over HTTP', async () => {
      const userId = await t.createUser({ grams: '1' });
      const { body } = await t.placeOrder({ userId, side: 'SELL', quantityGrams: '1' }).expect(201);

      const found = await t.http.get(`/mock-supplier/trades/${body.id}`).expect(200);
      expect(found.body).toMatchObject({
        reference: body.id,
        status: 'EXECUTED',
        tradeId: body.supplierTradeId,
      });
      await t.http.get(`/mock-supplier/trades/${randomUUID()}`).expect(404);
    });

    it('exposes its behaviour switch over HTTP', async () => {
      await t.http.put('/mock-supplier/behaviour').send({ mode: 'REJECT' }).expect(200);
      const current = await t.http.get('/mock-supplier/behaviour').expect(200);
      expect(current.body).toEqual({ mode: 'REJECT', latencyMs: 0 });
      await t.http.put('/mock-supplier/behaviour').send({ mode: 'NOPE' }).expect(400);
    });
  });
});
