import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsMongoId, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { formatMgAsGrams } from '../../../common/money/money';
import { TradeSide } from '../../../common/trading/trade-side.enum';
import { OrderDocument, OrderStatus } from '../order.schema';

export class CreateOrderDto {
  @ApiProperty({ example: '000000000000000000000001' })
  @IsMongoId()
  userId: string;

  @ApiProperty({ enum: TradeSide })
  @IsEnum(TradeSide)
  side: TradeSide;

  @ApiProperty({
    example: '1.250',
    description: 'Gold quantity in grams, as a decimal string with at most 3 decimals (1 mg)',
  })
  @IsString()
  @Matches(/^\d{1,9}(\.\d{1,3})?$/, {
    message: 'quantityGrams must be a decimal string with at most 3 decimal places, e.g. "1.250"',
  })
  quantityGrams: string;
}

export class ListOrdersQueryDto {
  @ApiProperty({ example: '000000000000000000000001' })
  @IsMongoId()
  userId: string;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(200)
  limit: number = 50;
}

class OrderStatusChangeResponse {
  @ApiProperty({ enum: OrderStatus })
  status: OrderStatus;

  @ApiProperty()
  at: Date;

  @ApiPropertyOptional()
  reason?: string;
}

export class OrderResponse {
  @ApiProperty()
  id: string;

  @ApiProperty()
  userId: string;

  @ApiProperty()
  idempotencyKey: string;

  @ApiProperty({ enum: TradeSide })
  side: TradeSide;

  @ApiProperty({
    enum: OrderStatus,
    description:
      'RESERVED / UNCERTAIN are still in progress and resolve on their own; ' +
      'COMPLETED / REJECTED / FAILED are final.',
  })
  status: OrderStatus;

  @ApiProperty({ example: '1.250' })
  quantityGrams: string;

  @ApiProperty({ example: '1250' })
  quantityMg: string;

  @ApiProperty({ example: '75000000', description: 'Rials per gram' })
  unitPriceRial: string;

  @ApiProperty({ example: '93750000' })
  totalRial: string;

  @ApiPropertyOptional()
  supplierTradeId?: string;

  @ApiPropertyOptional()
  failureReason?: string;

  @ApiProperty({ type: [OrderStatusChangeResponse] })
  statusHistory: OrderStatusChangeResponse[];

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  static from(order: OrderDocument): OrderResponse {
    return {
      id: order.id,
      userId: order.userId.toHexString(),
      idempotencyKey: order.idempotencyKey,
      side: order.side,
      status: order.status,
      quantityGrams: formatMgAsGrams(order.quantityMg),
      quantityMg: order.quantityMg.toString(),
      unitPriceRial: order.unitPriceRial.toString(),
      totalRial: order.totalRial.toString(),
      supplierTradeId: order.supplierTradeId,
      failureReason: order.failureReason,
      statusHistory: order.statusHistory.map(({ status, at, reason }) => ({ status, at, reason })),
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    };
  }
}

export class RecoverySummaryResponse {
  @ApiProperty()
  processed: number;

  @ApiProperty()
  completed: number;

  @ApiProperty()
  rejected: number;

  @ApiProperty()
  failed: number;

  @ApiProperty()
  stillOpen: number;

  @ApiProperty()
  errors: number;
}
