import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { TransactionRunner } from '../../common/database/transaction-runner';
import { toBigInt } from '../../common/money/money';
import { Asset } from '../wallets/asset.enum';
import { LedgerEntry } from '../wallets/schemas/ledger-entry.schema';
import { Wallet } from '../wallets/schemas/wallet.schema';

export enum BalanceType {
  AVAILABLE = 'AVAILABLE',
  RESERVED = 'RESERVED',
}

export interface ReconciliationRow {
  userId: string;
  asset: Asset;
  balanceType: BalanceType;
  /** Balance stored on the wallet. */
  recordedBalance: bigint;
  /** Balance derived by summing the ledger. */
  calculatedBalance: bigint;
  /** recorded - calculated; non-zero means a discrepancy. */
  difference: bigint;
}

export interface ReconciliationReport {
  generatedAt: Date;
  /** Number of (user, asset, balance type) balances compared. */
  checked: number;
  mismatches: ReconciliationRow[];
  /** Every compared balance, only when explicitly requested. */
  rows?: ReconciliationRow[];
}

interface LedgerSum {
  _id: { userId: Types.ObjectId; asset: Asset };
  available: unknown;
  reserved: unknown;
}

/**
 * Compares each wallet's stored balances with the balances implied by its ledger entries.
 * Strictly read-only: it reports discrepancies and never corrects anything.
 */
@Injectable()
export class ReconciliationService {
  constructor(
    @InjectModel(Wallet.name) private readonly walletModel: Model<Wallet>,
    @InjectModel(LedgerEntry.name) private readonly ledgerModel: Model<LedgerEntry>,
    private readonly transactions: TransactionRunner,
  ) {}

  async reconcile(options: { includeMatches?: boolean } = {}): Promise<ReconciliationReport> {
    // Both collections are read from one snapshot. Without it, an order committing between the
    // two reads would show up as a false discrepancy.
    const { wallets, sums } = await this.transactions.run(async (session) => ({
      wallets: await this.walletModel.find().session(session).lean().exec(),
      sums: await this.ledgerModel
        .aggregate<LedgerSum>([
          {
            $group: {
              _id: { userId: '$userId', asset: '$asset' },
              available: { $sum: '$availableDelta' },
              reserved: { $sum: '$reservedDelta' },
            },
          },
        ])
        .session(session)
        .exec(),
    }));

    const calculated = new Map<string, { available: bigint; reserved: bigint }>();
    for (const sum of sums) {
      calculated.set(keyOf(sum._id.userId, sum._id.asset), {
        available: toBigInt(sum.available),
        reserved: toBigInt(sum.reserved),
      });
    }

    const rows: ReconciliationRow[] = [];
    const compare = (
      userId: Types.ObjectId,
      asset: Asset,
      recorded: { available: bigint; reserved: bigint },
      derived: { available: bigint; reserved: bigint },
    ): void => {
      for (const [balanceType, bucket] of [
        [BalanceType.AVAILABLE, 'available'],
        [BalanceType.RESERVED, 'reserved'],
      ] as const) {
        rows.push({
          userId: userId.toHexString(),
          asset,
          balanceType,
          recordedBalance: recorded[bucket],
          calculatedBalance: derived[bucket],
          difference: recorded[bucket] - derived[bucket],
        });
      }
    };

    for (const wallet of wallets) {
      const key = keyOf(wallet.userId, wallet.asset);
      compare(
        wallet.userId,
        wallet.asset,
        { available: toBigInt(wallet.available), reserved: toBigInt(wallet.reserved) },
        calculated.get(key) ?? ZERO,
      );
      calculated.delete(key);
    }

    // Ledger entries that point at a wallet which does not exist are discrepancies too.
    for (const sum of sums) {
      const derived = calculated.get(keyOf(sum._id.userId, sum._id.asset));
      if (derived) compare(sum._id.userId, sum._id.asset, ZERO, derived);
    }

    rows.sort(
      (a, b) =>
        a.userId.localeCompare(b.userId) ||
        a.asset.localeCompare(b.asset) ||
        a.balanceType.localeCompare(b.balanceType),
    );

    return {
      generatedAt: new Date(),
      checked: rows.length,
      mismatches: rows.filter((row) => row.difference !== 0n),
      rows: options.includeMatches ? rows : undefined,
    };
  }
}

const ZERO = { available: 0n, reserved: 0n };

function keyOf(userId: Types.ObjectId, asset: Asset): string {
  return `${userId.toHexString()}:${asset}`;
}
