import { Injectable } from '@nestjs/common';
import { rialValueOf } from '../../common/money/money';
import { TradeSide } from '../../common/trading/trade-side.enum';
import { AppConfig } from '../../config/app.config';

export interface Quote {
  unitPriceRial: bigint;
  totalRial: bigint;
}

/**
 * Source of the gold price. The price is fixed by configuration for this exercise; a live feed
 * would replace this class without touching its callers.
 */
@Injectable()
export class PricingService {
  constructor(private readonly config: AppConfig) {}

  /** Price of one gram of gold, in Rials. */
  get unitPriceRial(): bigint {
    return this.config.goldPricePerGramRial;
  }

  /**
   * Rial value of an order. Any sub-Rial remainder is rounded against the user (a buyer pays the
   * next whole Rial, a seller receives the previous one) so rounding can never create money.
   */
  quote(side: TradeSide, quantityMg: bigint): Quote {
    const unitPriceRial = this.unitPriceRial;
    const totalRial = rialValueOf(
      quantityMg,
      unitPriceRial,
      side === TradeSide.BUY ? 'UP' : 'DOWN',
    );
    return { unitPriceRial, totalRial };
  }
}
