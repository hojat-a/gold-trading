import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';

/**
 * Waits for every model's indexes before the application accepts work.
 *
 * Unique indexes carry correctness guarantees here (idempotency keys, one wallet per asset, no
 * double posting), so serving a request before they exist would not be safe.
 */
@Injectable()
export class IndexInitializer implements OnModuleInit {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  async onModuleInit(): Promise<void> {
    await Promise.all(
      this.connection.modelNames().map((name) => this.connection.model(name).init()),
    );
  }
}
