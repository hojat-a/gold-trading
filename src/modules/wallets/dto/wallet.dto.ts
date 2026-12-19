import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsMongoId, IsOptional, Max, Min } from 'class-validator';
import { Asset, ASSET_UNIT } from '../asset.enum';
import { LedgerEntryDocument, LedgerEntryType } from '../schemas/ledger-entry.schema';
import { WalletDocument } from '../schemas/wallet.schema';

export class WalletBalanceResponse {
  @ApiProperty({ enum: Asset })
  asset: Asset;

  @ApiProperty({ example: 'MILLIGRAM', description: 'Unit of every amount in this object' })
  unit: string;

  @ApiProperty({ example: '10000', description: 'Usable balance (integer string)' })
  available: string;

  @ApiProperty({ example: '0', description: 'Held for open orders (integer string)' })
  reserved: string;

  @ApiProperty({ example: '10000', description: 'available + reserved' })
  total: string;

  static from(wallet: WalletDocument): WalletBalanceResponse {
    return {
      asset: wallet.asset,
      unit: ASSET_UNIT[wallet.asset],
      available: wallet.available.toString(),
      reserved: wallet.reserved.toString(),
      total: (wallet.available + wallet.reserved).toString(),
    };
  }
}

export class WalletResponse {
  @ApiProperty()
  userId: string;

  @ApiProperty({ type: [WalletBalanceResponse] })
  balances: WalletBalanceResponse[];
}

export class LedgerEntryResponse {
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: Asset })
  asset: Asset;

  @ApiProperty({ enum: LedgerEntryType })
  type: LedgerEntryType;

  @ApiProperty({ example: '-1000' })
  availableDelta: string;

  @ApiProperty({ example: '1000' })
  reservedDelta: string;

  @ApiProperty({ example: '9000' })
  availableAfter: string;

  @ApiProperty({ example: '1000' })
  reservedAfter: string;

  @ApiPropertyOptional()
  orderId?: string;

  @ApiPropertyOptional()
  description?: string;

  @ApiProperty()
  createdAt: Date;

  static from(entry: LedgerEntryDocument): LedgerEntryResponse {
    return {
      id: entry.id,
      asset: entry.asset,
      type: entry.type,
      availableDelta: entry.availableDelta.toString(),
      reservedDelta: entry.reservedDelta.toString(),
      availableAfter: entry.availableAfter.toString(),
      reservedAfter: entry.reservedAfter.toString(),
      orderId: entry.orderId?.toHexString(),
      description: entry.description,
      createdAt: entry.createdAt,
    };
  }
}

export class LedgerQueryDto {
  @ApiPropertyOptional({ enum: Asset })
  @IsOptional()
  @IsEnum(Asset)
  asset?: Asset;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(200)
  limit: number = 50;

  @ApiPropertyOptional({ description: 'Return entries older than this entry id' })
  @IsOptional()
  @IsMongoId()
  before?: string;
}
