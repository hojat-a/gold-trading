import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PricingModule } from '../pricing/pricing.module';
import { SupplierModule } from '../supplier/supplier.module';
import { WalletsModule } from '../wallets/wallets.module';
import { Order, OrderSchema } from './order.schema';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { OrderExecutionService } from './services/order-execution.service';
import { OrderPlacementService } from './services/order-placement.service';
import { OrderRecoveryService } from './services/order-recovery.service';
import { OrderSettlementService } from './services/order-settlement.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Order.name, schema: OrderSchema }]),
    WalletsModule,
    PricingModule,
    SupplierModule,
  ],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    OrderPlacementService,
    OrderSettlementService,
    OrderExecutionService,
    OrderRecoveryService,
  ],
  exports: [OrdersService, OrderPlacementService, OrderRecoveryService],
})
export class OrdersModule {}
