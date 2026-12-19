import { Body, Controller, Get, NotFoundException, Param, Put } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { SupplierTradeStatus } from '../gold-supplier.port';
import { MockGoldSupplierService } from './mock-gold-supplier.service';
import { MockSupplierMode } from './mock-supplier.schemas';

class UpdateMockSupplierBehaviourDto {
  @ApiPropertyOptional({ enum: MockSupplierMode })
  @IsOptional()
  @IsEnum(MockSupplierMode)
  mode?: MockSupplierMode;

  @ApiPropertyOptional({ minimum: 0, maximum: 60000, description: 'Artificial response delay' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60_000)
  latencyMs?: number;
}

class MockSupplierBehaviourResponse {
  @ApiProperty({ enum: MockSupplierMode })
  mode: MockSupplierMode;

  @ApiProperty()
  latencyMs: number;
}

class SupplierTradeResponse {
  @ApiProperty()
  reference: string;

  @ApiProperty()
  tradeId: string;

  @ApiProperty({ enum: SupplierTradeStatus })
  status: SupplierTradeStatus;

  @ApiPropertyOptional()
  reason?: string;
}

/** Control panel of the simulated supplier. Not part of the product API. */
@ApiTags('Mock supplier')
@Controller('mock-supplier')
export class MockSupplierController {
  constructor(private readonly supplier: MockGoldSupplierService) {}

  @Get('behaviour')
  @ApiOperation({ summary: 'Current simulated behaviour' })
  @ApiOkResponse({ type: MockSupplierBehaviourResponse })
  getBehaviour(): Promise<MockSupplierBehaviourResponse> {
    return this.supplier.getBehaviour();
  }

  @Put('behaviour')
  @ApiOperation({
    summary: 'Choose how the supplier reacts',
    description:
      'SUCCESS: executes and confirms. REJECT: definitive rejection. ' +
      'SUCCESS_NO_RESPONSE: executes but the response is lost. ' +
      'DISCONNECT: connection drops before execution and inquiries fail too.',
  })
  @ApiOkResponse({ type: MockSupplierBehaviourResponse })
  setBehaviour(
    @Body() body: UpdateMockSupplierBehaviourDto,
  ): Promise<MockSupplierBehaviourResponse> {
    return this.supplier.setBehaviour(body);
  }

  @Get('trades/:reference')
  @ApiOperation({ summary: 'Inquire a trade by its unique reference (the order id)' })
  @ApiOkResponse({ type: SupplierTradeResponse })
  @ApiNotFoundResponse({ description: 'The supplier has never seen this reference' })
  async getTrade(@Param('reference') reference: string): Promise<SupplierTradeResponse> {
    const trade = await this.supplier.findTrade(reference);
    if (!trade) throw new NotFoundException(`No trade with reference "${reference}"`);
    return trade;
  }
}
