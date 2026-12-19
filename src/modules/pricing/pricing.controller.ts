import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { PricingService } from './pricing.service';

class GoldPriceResponse {
  @ApiProperty({ example: '75000000', description: 'Rials per gram (integer string)' })
  pricePerGramRial: string;
}

@ApiTags('Pricing')
@Controller('pricing')
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  @Get('gold')
  @ApiOperation({ summary: 'Current (fixed) gold price' })
  @ApiOkResponse({ type: GoldPriceResponse })
  getGoldPrice(): GoldPriceResponse {
    return { pricePerGramRial: this.pricing.unitPriceRial.toString() };
  }
}
