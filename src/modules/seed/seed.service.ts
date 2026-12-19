import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Types } from 'mongoose';
import { TransactionRunner } from '../../common/database/transaction-runner';
import { AppConfig } from '../../config/app.config';
import { UsersService } from '../users/users.service';
import { Asset } from '../wallets/asset.enum';
import { WalletService } from '../wallets/wallet.service';
import { SEED_USERS, SeedUser } from './seed.data';

/**
 * Creates the demo users and their opening balances.
 *
 * Opening balances go through the regular deposit path, so they are in the ledger like any
 * other movement. Each user is created in one transaction and skipped if already present,
 * which makes the seed safe to run repeatedly and from several instances at once.
 */
@Injectable()
export class SeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SeedService.name);

  constructor(
    private readonly users: UsersService,
    private readonly wallets: WalletService,
    private readonly transactions: TransactionRunner,
    private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.seedOnBoot) await this.seed();
  }

  /** Returns the number of users created by this call. */
  async seed(users: readonly SeedUser[] = SEED_USERS): Promise<number> {
    let created = 0;
    for (const user of users) {
      if (await this.createUser(user)) created++;
    }
    this.logger.log(`Seed finished: ${created} created, ${users.length - created} already existed`);
    return created;
  }

  private async createUser(user: SeedUser): Promise<boolean> {
    const userId = new Types.ObjectId(user.id);
    try {
      await this.transactions.run(async (session) => {
        await this.users.create({ id: userId, name: user.name }, session);
        await this.wallets.openWallets(userId, session);
        const opening = [
          { asset: Asset.IRR, amount: user.rial },
          { asset: Asset.GOLD, amount: user.goldMg },
        ];
        for (const { asset, amount } of opening) {
          if (amount > 0n) {
            await this.wallets.deposit(
              { userId, asset, amount, description: 'Opening balance' },
              session,
            );
          }
        }
      });
      return true;
    } catch (error) {
      if ((error as { code?: number }).code === 11000) return false;
      throw error;
    }
  }
}
