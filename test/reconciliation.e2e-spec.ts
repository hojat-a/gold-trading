import { Types } from 'mongoose';
import { MockSupplierMode } from '../src/modules/supplier/mock/mock-supplier.schemas';
import { PRICE_PER_GRAM, TestApp } from './support/test-app';

describe('Financial reconciliation', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await TestApp.create();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const report = async (query = '') =>
    (await t.http.get(`/reconciliation${query}`).expect(200)).body;

  it('reports a clean book after a mix of completed, rejected and unresolved orders', async () => {
    const userId = await t.createUser({ grams: '10', rial: PRICE_PER_GRAM * 10n });
    await t.placeOrder({ userId, side: 'SELL', quantityGrams: '1.234' }).expect(201);
    await t.placeOrder({ userId, side: 'BUY', quantityGrams: '0.5' }).expect(201);
    await t.setSupplier(MockSupplierMode.REJECT);
    await t.placeOrder({ userId, side: 'BUY', quantityGrams: '2' }).expect(201);
    await t.setSupplier(MockSupplierMode.SUCCESS_NO_RESPONSE);
    await t.placeOrder({ userId, side: 'SELL', quantityGrams: '3' }).expect(202);

    const result = await report('?includeMatches=true');

    // 1 user x 2 assets x 2 balance types
    expect(result).toMatchObject({ consistent: true, checked: 4, mismatches: [] });
    expect(result.rows).toHaveLength(4);
    expect(result.rows).toContainEqual({
      userId,
      asset: 'GOLD',
      balanceType: 'RESERVED',
      recordedBalance: '3000',
      calculatedBalance: '3000',
      difference: '0',
    });
  });

  it('detects a wallet balance that was changed without a ledger entry', async () => {
    const victim = await t.createUser({ grams: '10', rial: 1_000n });
    const bystander = await t.createUser({ grams: '1' });
    await t
      .collection('wallets')
      .updateOne(
        { userId: new Types.ObjectId(victim), asset: 'GOLD' },
        { $inc: { available: 2500 } },
      );

    const result = await report();

    expect(result.consistent).toBe(false);
    expect(result.mismatches).toEqual([
      {
        userId: victim,
        asset: 'GOLD',
        balanceType: 'AVAILABLE',
        recordedBalance: '12500',
        calculatedBalance: '10000',
        difference: '2500',
      },
    ]);
    expect(result.mismatches.some((row: { userId: string }) => row.userId === bystander)).toBe(
      false,
    );
  });

  it('detects a missing ledger entry', async () => {
    const userId = await t.createUser({ grams: '10' });
    const { body } = await t.placeOrder({ userId, side: 'SELL', quantityGrams: '4' }).expect(201);
    await t
      .collection('ledger_entries')
      .deleteOne({ orderId: new Types.ObjectId(body.id), type: 'SETTLEMENT_CREDIT' });

    const result = await report();

    expect(result.mismatches).toEqual([
      {
        userId,
        asset: 'IRR',
        balanceType: 'AVAILABLE',
        recordedBalance: (PRICE_PER_GRAM * 4n).toString(),
        calculatedBalance: '0',
        difference: (PRICE_PER_GRAM * 4n).toString(),
      },
    ]);
  });

  it('detects money that is stuck in the wrong bucket', async () => {
    const userId = await t.createUser({ rial: 1_000n });
    await t
      .collection('wallets')
      .updateOne(
        { userId: new Types.ObjectId(userId), asset: 'IRR' },
        { $inc: { available: -400, reserved: 400 } },
      );

    const result = await report();

    // The total is unchanged, yet both buckets are flagged.
    expect(
      result.mismatches.map((row: { balanceType: string; difference: string }) => [
        row.balanceType,
        row.difference,
      ]),
    ).toEqual([
      ['AVAILABLE', '-400'],
      ['RESERVED', '400'],
    ]);
  });

  it('detects ledger entries that belong to no wallet', async () => {
    const ghost = new Types.ObjectId();
    await t.collection('ledger_entries').insertOne({
      userId: ghost,
      asset: 'IRR',
      type: 'DEPOSIT',
      availableDelta: 777n,
      reservedDelta: 0n,
      availableAfter: 777n,
      reservedAfter: 0n,
      createdAt: new Date(),
    });

    const result = await report();

    expect(result.mismatches).toEqual([
      {
        userId: ghost.toHexString(),
        asset: 'IRR',
        balanceType: 'AVAILABLE',
        recordedBalance: '0',
        calculatedBalance: '777',
        difference: '-777',
      },
    ]);
  });

  it('only reports: it never corrects a balance', async () => {
    const userId = await t.createUser({ grams: '10' });
    await t
      .collection('wallets')
      .updateOne({ userId: new Types.ObjectId(userId), asset: 'GOLD' }, { $inc: { available: 1 } });
    const snapshot = async () => ({
      wallets: await t.collection('wallets').find().sort({ _id: 1 }).toArray(),
      ledger: await t.collection('ledger_entries').find().sort({ _id: 1 }).toArray(),
    });
    const before = await snapshot();

    await report();
    await report('?includeMatches=true');

    expect(await snapshot()).toEqual(before);
    expect((await report()).mismatches).toHaveLength(1);
  });

  it('is exact for amounts beyond the range of JavaScript numbers', async () => {
    const huge = 9_007_199_254_740_993n; // 2^53 + 1, not representable as a double
    const userId = await t.createUser({ rial: huge });

    expect((await t.balances(userId)).rial.available).toBe(huge);
    expect((await report('?includeMatches=true')).rows).toContainEqual(
      expect.objectContaining({
        userId,
        asset: 'IRR',
        balanceType: 'AVAILABLE',
        recordedBalance: huge.toString(),
        calculatedBalance: huge.toString(),
        difference: '0',
      }),
    );
    await t
      .collection('wallets')
      .updateOne({ userId: new Types.ObjectId(userId), asset: 'IRR' }, { $inc: { available: 1n } });
    expect((await report()).mismatches[0]).toMatchObject({ difference: '1' });
  });
});
