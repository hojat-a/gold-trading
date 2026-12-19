import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, QueryFilter, Model, Types } from 'mongoose';
import { InsufficientBalanceError, NotFoundError } from '../../common/errors/domain.error';
import { Asset } from './asset.enum';
import { LedgerEntry, LedgerEntryDocument, LedgerEntryType } from './schemas/ledger-entry.schema';
import { Wallet, WalletDocument } from './schemas/wallet.schema';

export interface Movement {
  userId: Types.ObjectId;
  asset: Asset;
  /** Positive amount in the asset's smallest unit. */
  amount: bigint;
  orderId?: Types.ObjectId;
  description?: string;
}

interface Posting extends Omit<Movement, 'amount'> {
  type: LedgerEntryType;
  availableDelta: bigint;
  reservedDelta: bigint;
}

export interface LedgerQuery {
  asset?: Asset;
  limit: number;
  /** Return entries older than this entry id (keyset pagination). */
  before?: Types.ObjectId;
}

/**
 * The only writer of wallets and the ledger.
 *
 * Every mutation requires the caller's transaction session, so a balance change, its ledger
 * entry and the business record that caused it (an order) commit or roll back together.
 */
@Injectable()
export class WalletService {
  constructor(
    @InjectModel(Wallet.name) private readonly walletModel: Model<Wallet>,
    @InjectModel(LedgerEntry.name) private readonly ledgerModel: Model<LedgerEntry>,
  ) {}

  // ---------------------------------------------------------------- queries

  async getWallets(userId: Types.ObjectId): Promise<WalletDocument[]> {
    const wallets = await this.walletModel.find({ userId }).sort({ asset: 1 }).exec();
    if (wallets.length === 0) throw new NotFoundError('Wallet', userId.toHexString());
    return wallets;
  }

  getLedger(userId: Types.ObjectId, query: LedgerQuery): Promise<LedgerEntryDocument[]> {
    const filter: QueryFilter<LedgerEntry> = { userId };
    if (query.asset) filter.asset = query.asset;
    if (query.before) filter._id = { $lt: query.before };
    return this.ledgerModel.find(filter).sort({ _id: -1 }).limit(query.limit).exec();
  }

  // -------------------------------------------------------------- mutations

  /** Creates an empty wallet for every asset. Fails on duplicates (unique index). */
  async openWallets(userId: Types.ObjectId, session: ClientSession): Promise<void> {
    await this.walletModel.create(
      Object.values(Asset).map((asset) => ({ userId, asset, available: 0n, reserved: 0n })),
      { session, ordered: true },
    );
  }

  /** Adds new funds to the available balance. */
  deposit(movement: Movement, session: ClientSession): Promise<WalletDocument> {
    return this.post(
      {
        ...movement,
        type: LedgerEntryType.DEPOSIT,
        availableDelta: movement.amount,
        reservedDelta: 0n,
      },
      session,
    );
  }

  /** Moves funds from available to reserved. Throws InsufficientBalanceError if short. */
  reserve(movement: Movement, session: ClientSession): Promise<WalletDocument> {
    return this.post(
      {
        ...movement,
        type: LedgerEntryType.RESERVE,
        availableDelta: -movement.amount,
        reservedDelta: movement.amount,
      },
      session,
    );
  }

  /** Moves previously reserved funds back to available. */
  release(movement: Movement, session: ClientSession): Promise<WalletDocument> {
    return this.post(
      {
        ...movement,
        type: LedgerEntryType.RELEASE,
        availableDelta: movement.amount,
        reservedDelta: -movement.amount,
      },
      session,
    );
  }

  /** Removes reserved funds from the wallet for good (the paying leg of a settlement). */
  settleDebit(movement: Movement, session: ClientSession): Promise<WalletDocument> {
    return this.post(
      {
        ...movement,
        type: LedgerEntryType.SETTLEMENT_DEBIT,
        availableDelta: 0n,
        reservedDelta: -movement.amount,
      },
      session,
    );
  }

  /** Adds the proceeds of a settlement to the available balance (the receiving leg). */
  settleCredit(movement: Movement, session: ClientSession): Promise<WalletDocument> {
    return this.post(
      {
        ...movement,
        type: LedgerEntryType.SETTLEMENT_CREDIT,
        availableDelta: movement.amount,
        reservedDelta: 0n,
      },
      session,
    );
  }

  /**
   * Applies one balance change and records it.
   *
   * The sufficiency check and the update are a single atomic `findOneAndUpdate`: the filter only
   * matches while the bucket being debited holds enough, so two concurrent debits can never both
   * succeed against the same funds. This holds across any number of application instances
   * because the decision is made by the database, not by application memory.
   */
  private async post(posting: Posting, session: ClientSession): Promise<WalletDocument> {
    const { userId, asset, availableDelta, reservedDelta } = posting;
    if (availableDelta === 0n && reservedDelta === 0n) {
      throw new RangeError('A ledger posting must move a non-zero amount');
    }

    const filter: QueryFilter<Wallet> = { userId, asset };
    if (availableDelta < 0n) filter.available = { $gte: -availableDelta };
    if (reservedDelta < 0n) filter.reserved = { $gte: -reservedDelta };

    const wallet = await this.walletModel.findOneAndUpdate(
      filter,
      { $inc: { available: availableDelta, reserved: reservedDelta } },
      { returnDocument: 'after', session },
    );

    if (!wallet) {
      const exists = await this.walletModel.exists({ userId, asset }).session(session);
      if (!exists) throw new NotFoundError('Wallet', `${userId.toHexString()}/${asset}`);
      throw new InsufficientBalanceError(
        `Insufficient ${availableDelta < 0n ? 'available' : 'reserved'} ${asset} balance`,
        { asset, required: (availableDelta < 0n ? -availableDelta : -reservedDelta).toString() },
      );
    }

    await this.ledgerModel.create(
      [
        {
          userId,
          asset,
          type: posting.type,
          availableDelta,
          reservedDelta,
          availableAfter: wallet.available,
          reservedAfter: wallet.reserved,
          orderId: posting.orderId,
          description: posting.description,
        },
      ],
      { session },
    );

    return wallet;
  }
}
