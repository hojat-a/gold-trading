import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp, setupSwagger } from './app.setup';
import { AppConfig } from './config/app.config';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  setupSwagger(app);

  const { port } = app.get(AppConfig);
  await app.listen(port);
  Logger.log(`Listening on http://localhost:${port} (API docs at /docs)`, 'Bootstrap');
}

void bootstrap();
