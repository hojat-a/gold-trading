import { Controller, Get, Param, Query } from '@nestjs/common';
import { ParseObjectIdPipe } from '@nestjs/mongoose';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Types } from 'mongoose';
import {
  LedgerEntryResponse,
  LedgerQueryDto,
  WalletBalanceResponse,
  WalletResponse,
} from './dto/wallet.dto';
import { WalletService } from './wallet.service';

@ApiTags('Wallets')
@Controller('wallets')
export class WalletsController {
  constructor(private readonly wallets: WalletService) {}

  @Get(':userId')
  @ApiOperation({ summary: 'Available and reserved balance of every asset of a user' })
  @ApiParam({ name: 'userId', type: String })
  @ApiOkResponse({ type: WalletResponse })
  async getWallet(
    @Param('userId', ParseObjectIdPipe) userId: Types.ObjectId,
  ): Promise<WalletResponse> {
    const wallets = await this.wallets.getWallets(userId);
    return {
      userId: userId.toHexString(),
      balances: wallets.map((wallet) => WalletBalanceResponse.from(wallet)),
    };
  }

  @Get(':userId/ledger')
  @ApiOperation({ summary: 'Financial history of a user, newest first' })
  @ApiParam({ name: 'userId', type: String })
  @ApiOkResponse({ type: [LedgerEntryResponse] })
  async getLedger(
    @Param('userId', ParseObjectIdPipe) userId: Types.ObjectId,
    @Query() query: LedgerQueryDto,
  ): Promise<LedgerEntryResponse[]> {
    const entries = await this.wallets.getLedger(userId, {
      asset: query.asset,
      limit: query.limit,
      before: query.before ? new Types.ObjectId(query.before) : undefined,
    });
    return entries.map((entry) => LedgerEntryResponse.from(entry));
  }
}
