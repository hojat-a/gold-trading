import { HttpStatus } from '@nestjs/common';

/**
 * Base class for expected business failures. Each carries a stable machine-readable `code`
 * that API clients can branch on, independent of the human-readable message.
 */
export abstract class DomainError extends Error {
  abstract readonly code: string;
  abstract readonly httpStatus: HttpStatus;

  constructor(
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationFailedError extends DomainError {
  readonly code = 'VALIDATION_FAILED';
  readonly httpStatus = HttpStatus.BAD_REQUEST;
}

export class NotFoundError extends DomainError {
  readonly code: string;
  readonly httpStatus = HttpStatus.NOT_FOUND;

  constructor(resource: string, id: string) {
    super(`${resource} "${id}" was not found`);
    this.code = `${resource.toUpperCase().replace(/\s+/g, '_')}_NOT_FOUND`;
  }
}

export class InsufficientBalanceError extends DomainError {
  readonly code = 'INSUFFICIENT_BALANCE';
  readonly httpStatus = HttpStatus.UNPROCESSABLE_ENTITY;
}

export class IdempotencyKeyConflictError extends DomainError {
  readonly code = 'IDEMPOTENCY_KEY_CONFLICT';
  readonly httpStatus = HttpStatus.CONFLICT;
}
