import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ParseObjectIdPipe } from '@nestjs/mongoose';
import {
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Types } from 'mongoose';
import { ValidationFailedError } from '../../common/errors/domain.error';
import { parseGramsToMg } from '../../common/money/money';
import {
  CreateOrderDto,
  ListOrdersQueryDto,
  OrderResponse,
  RecoverySummaryResponse,
} from './dto/order.dto';
import { IDEMPOTENCY_KEY_HEADER, IdempotencyKey } from './idempotency-key.decorator';
import { isTerminal } from './order.schema';
import { OrdersService } from './orders.service';
import { OrderRecoveryService } from './services/order-recovery.service';

@ApiTags('Orders')
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly recovery: OrderRecoveryService,
  ) {}

  @Post()
  @ApiOperation({
    summary: 'Place a buy or sell order',
    description:
      'Idempotent: repeating a request with the same Idempotency-Key (per user) returns the ' +
      'original order and never trades twice. Safe to retry after any network error or 5xx.',
  })
  @ApiHeader({
    name: IDEMPOTENCY_KEY_HEADER,
    required: true,
    description: 'Unique key chosen by the client for this order (e.g. a UUID)',
  })
  @ApiCreatedResponse({ type: OrderResponse, description: 'Order reached a final state' })
  @ApiAcceptedResponse({
    type: OrderResponse,
    description: 'Order accepted, outcome not known yet; poll GET /orders/{id}',
  })
  @ApiOkResponse({ type: OrderResponse, description: 'Replay of an earlier request' })
  @ApiConflictResponse({ description: 'Idempotency-Key reused with a different payload' })
  @ApiUnprocessableEntityResponse({ description: 'Insufficient balance' })
  async create(
    @Body() body: CreateOrderDto,
    @IdempotencyKey() idempotencyKey: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OrderResponse> {
    const { order, replayed } = await this.orders.create({
      userId: new Types.ObjectId(body.userId),
      idempotencyKey,
      side: body.side,
      quantityMg: toMilligrams(body.quantityGrams),
    });

    if (replayed) {
      response.setHeader('Idempotent-Replayed', 'true');
      response.status(HttpStatus.OK);
    } else {
      response.status(isTerminal(order.status) ? HttpStatus.CREATED : HttpStatus.ACCEPTED);
    }
    return OrderResponse.from(order);
  }

  @Get()
  @ApiOperation({ summary: 'Orders of a user, newest first' })
  @ApiOkResponse({ type: [OrderResponse] })
  async list(@Query() query: ListOrdersQueryDto): Promise<OrderResponse[]> {
    const orders = await this.orders.listByUser(new Types.ObjectId(query.userId), query.limit);
    return orders.map((order) => OrderResponse.from(order));
  }

  @Post('recovery/run')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Run a recovery pass now',
    description:
      'Resolves open orders that are due. The same pass runs automatically on boot and on a ' +
      'timer; this endpoint exists for operations and demos.',
  })
  @ApiOkResponse({ type: RecoverySummaryResponse })
  runRecovery(): Promise<RecoverySummaryResponse> {
    return this.recovery.runOnce();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an order' })
  @ApiParam({ name: 'id', type: String })
  @ApiOkResponse({ type: OrderResponse })
  async get(@Param('id', ParseObjectIdPipe) id: Types.ObjectId): Promise<OrderResponse> {
    return OrderResponse.from(await this.orders.getById(id));
  }
}

function toMilligrams(grams: string): bigint {
  try {
    return parseGramsToMg(grams);
  } catch (error) {
    throw new ValidationFailedError((error as Error).message);
  }
}
