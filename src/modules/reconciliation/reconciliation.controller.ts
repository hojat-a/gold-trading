import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { Asset } from '../wallets/asset.enum';
import {
  BalanceType,
  ReconciliationReport,
  ReconciliationRow,
  ReconciliationService,
} from './reconciliation.service';

class ReconciliationQueryDto {
  @ApiPropertyOptional({
    default: false,
    description: 'Also list the balances that match (by default only mismatches are returned)',
  })
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  includeMatches: boolean = false;
}

class ReconciliationRowResponse {
  @ApiProperty()
  userId: string;

  @ApiProperty({ enum: Asset })
  asset: Asset;

  @ApiProperty({ enum: BalanceType })
  balanceType: BalanceType;

  @ApiProperty({ example: '10000', description: 'Balance stored on the wallet' })
  recordedBalance: string;

  @ApiProperty({ example: '9000', description: 'Balance derived from the ledger' })
  calculatedBalance: string;

  @ApiProperty({ example: '1000', description: 'recorded - calculated' })
  difference: string;

  static from(row: ReconciliationRow): ReconciliationRowResponse {
    return {
      userId: row.userId,
      asset: row.asset,
      balanceType: row.balanceType,
      recordedBalance: row.recordedBalance.toString(),
      calculatedBalance: row.calculatedBalance.toString(),
      difference: row.difference.toString(),
    };
  }
}

export class ReconciliationReportResponse {
  @ApiProperty()
  generatedAt: Date;

  @ApiProperty({ description: 'True when no mismatch was found' })
  consistent: boolean;

  @ApiProperty({ description: 'Number of balances compared' })
  checked: number;

  @ApiProperty({ type: [ReconciliationRowResponse] })
  mismatches: ReconciliationRowResponse[];

  @ApiPropertyOptional({ type: [ReconciliationRowResponse] })
  rows?: ReconciliationRowResponse[];

  static from(report: ReconciliationReport): ReconciliationReportResponse {
    return {
      generatedAt: report.generatedAt,
      consistent: report.mismatches.length === 0,
      checked: report.checked,
      mismatches: report.mismatches.map((row) => ReconciliationRowResponse.from(row)),
      rows: report.rows?.map((row) => ReconciliationRowResponse.from(row)),
    };
  }
}

@ApiTags('Reconciliation')
@Controller('reconciliation')
export class ReconciliationController {
  constructor(private readonly reconciliation: ReconciliationService) {}

  @Get()
  @ApiOperation({
    summary: 'Compare wallet balances with the ledger',
    description: 'Read-only. Reports discrepancies; never changes a balance.',
  })
  @ApiOkResponse({ type: ReconciliationReportResponse })
  async reconcile(@Query() query: ReconciliationQueryDto): Promise<ReconciliationReportResponse> {
    const report = await this.reconciliation.reconcile({ includeMatches: query.includeMatches });
    return ReconciliationReportResponse.from(report);
  }
}
