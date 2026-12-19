import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { WalletsModule } from '../wallets/wallets.module';
import { SeedService } from './seed.service';

@Module({
  imports: [UsersModule, WalletsModule],
  providers: [SeedService],
  exports: [SeedService],
})
export class SeedModule {}
