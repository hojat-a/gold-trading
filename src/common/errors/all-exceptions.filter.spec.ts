import { ArgumentsHost, BadRequestException, HttpStatus } from '@nestjs/common';
import { AllExceptionsFilter, isDatabaseUnavailable } from './all-exceptions.filter';
import { InsufficientBalanceError } from './domain.error';

function named(name: string, message = 'boom'): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

function run(exception: unknown) {
  const response = {
    headers: {} as Record<string, string>,
    statusCode: 0,
    body: undefined as unknown,
    setHeader(key: string, value: string) {
      this.headers[key] = value;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
    },
  };
  const host = { switchToHttp: () => ({ getResponse: () => response }) } as ArgumentsHost;
  const filter = new AllExceptionsFilter();
  (filter as unknown as { logger: { error: () => void } }).logger = { error: () => undefined };
  filter.catch(exception, host);
  return response;
}

describe('AllExceptionsFilter', () => {
  it('maps domain errors to their status and code', () => {
    const response = run(new InsufficientBalanceError('not enough', { asset: 'GOLD' }));
    expect(response.statusCode).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(response.body).toEqual({
      statusCode: 422,
      code: 'INSUFFICIENT_BALANCE',
      message: 'not enough',
      details: { asset: 'GOLD' },
    });
  });

  it('maps validation errors', () => {
    const response = run(new BadRequestException(['quantityGrams must be a string']));
    expect(response.body).toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      details: ['quantityGrams must be a string'],
    });
  });

  it.each([
    'MongoNetworkError',
    'MongoServerSelectionError',
    'MongooseServerSelectionError',
    'MongoNotConnectedError',
    'MongoPoolClearedError',
  ])('answers 503 with Retry-After when the database is down (%s)', (name) => {
    const response = run(named(name));
    expect(response.statusCode).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    expect(response.headers['Retry-After']).toBe('5');
    expect(response.body).toMatchObject({ code: 'DATABASE_UNAVAILABLE' });
  });

  it('hides the details of unexpected errors', () => {
    const response = run(new Error('secret internals'));
    expect(response.body).toEqual({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
  });

  it('recognises database outages only', () => {
    expect(isDatabaseUnavailable(named('MongoNetworkTimeoutError'))).toBe(true);
    expect(isDatabaseUnavailable(new Error('nope'))).toBe(false);
    expect(isDatabaseUnavailable('nope')).toBe(false);
  });
});
