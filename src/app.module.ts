import { Module } from '@nestjs/common';
import { DatabaseModule } from './common/database/database.module';
import { AppConfigModule } from './config/app-config.module';
import { HealthModule } from './modules/health/health.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { ReconciliationModule } from './modules/reconciliation/reconciliation.module';
import { SeedModule } from './modules/seed/seed.module';
import { SupplierModule } from './modules/supplier/supplier.module';
import { UsersModule } from './modules/users/users.module';
import { WalletsModule } from './modules/wallets/wallets.module';

@Module({
  imports: [
    AppConfigModule,
    DatabaseModule,
    HealthModule,
    UsersModule,
    WalletsModule,
    PricingModule,
    SupplierModule,
    OrdersModule,
    ReconciliationModule,
    SeedModule,
  ],
})
export class AppModule {}
