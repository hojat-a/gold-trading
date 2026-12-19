import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { GOLD_SUPPLIER } from './gold-supplier.port';
import { MockGoldSupplierService } from './mock/mock-gold-supplier.service';
import { MockSupplierController } from './mock/mock-supplier.controller';
import {
  MockSupplierSettings,
  MockSupplierSettingsSchema,
  MockSupplierTrade,
  MockSupplierTradeSchema,
} from './mock/mock-supplier.schemas';

/**
 * Provides the GOLD_SUPPLIER port. Swapping the mock for a real integration means changing the
 * `useExisting` binding below and nothing else.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MockSupplierTrade.name, schema: MockSupplierTradeSchema },
      { name: MockSupplierSettings.name, schema: MockSupplierSettingsSchema },
    ]),
  ],
  controllers: [MockSupplierController],
  providers: [
    MockGoldSupplierService,
    { provide: GOLD_SUPPLIER, useExisting: MockGoldSupplierService },
  ],
  exports: [GOLD_SUPPLIER, MockGoldSupplierService],
})
export class SupplierModule {}
