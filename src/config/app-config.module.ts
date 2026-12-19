import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppConfig } from './app.config';

@Global()
@Module({
  // ConfigModule only loads `.env` into process.env; AppConfig does the parsing and validation.
  imports: [ConfigModule.forRoot()],
  providers: [{ provide: AppConfig, useFactory: () => new AppConfig(process.env) }],
  exports: [AppConfig],
})
export class AppConfigModule {}
