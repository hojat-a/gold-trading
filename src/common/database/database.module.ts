// import { Global, Module } from '@nestjs/common';
// import { MongooseModule } from '@nestjs/mongoose';
// import { AppConfig } from '../../config/app.config';
// import { IndexInitializer } from './index-initializer';
// import { TransactionRunner } from './transaction-runner';

// @Global()
// @Module({
//   imports: [
//     MongooseModule.forRootAsync({
//       inject: [AppConfig],
//       useFactory: (config: AppConfig) => ({
//         uri: config.mongoUri,
//         // Read int64 back as bigint; the default (JS number) silently loses precision > 2^53.
//         useBigInt64: true,
//         // Fail fast instead of queueing operations in memory while the database is down.
//         bufferCommands: false,
//         serverSelectionTimeoutMS: 5_000,
//         retryWrites: true,
//         autoIndex: true,
//       }),
//     }),
//   ],
//   providers: [TransactionRunner, IndexInitializer],
//   exports: [TransactionRunner],
// })
// export class DatabaseModule {}


import * as os from 'node:os';
import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AppConfig } from '../../config/app.config';
import { IndexInitializer } from './index-initializer';
import { TransactionRunner } from './transaction-runner';

@Global()
@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        uri: config.mongoUri,

        // Workaround for MongoDB driver NODE-7832 in Jest.
        runtimeAdapters: {
          os,
        },

        // Read int64 back as bigint.
        useBigInt64: true,

        bufferCommands: false,
        serverSelectionTimeoutMS: 5_000,
        retryWrites: true,
        autoIndex: true,
      }),
    }),
  ],
  providers: [TransactionRunner, IndexInitializer],
  exports: [TransactionRunner],
})
export class DatabaseModule {}
