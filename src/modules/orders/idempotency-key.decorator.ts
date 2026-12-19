import { BadRequestException, createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
const KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,128}$/;

/** Extracts and validates the mandatory `Idempotency-Key` request header. */
export const IdempotencyKey = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const key = context.switchToHttp().getRequest<Request>().header(IDEMPOTENCY_KEY_HEADER);
  if (!key || !KEY_PATTERN.test(key)) {
    throw new BadRequestException(
      `${IDEMPOTENCY_KEY_HEADER} header is required: 8-128 characters of A-Z a-z 0-9 _ . : -`,
    );
  }
  return key;
});
