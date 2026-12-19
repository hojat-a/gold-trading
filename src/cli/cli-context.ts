import { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

/** Boots the application without the HTTP server or background workers, for one-off commands. */
export async function runCli(
  command: (app: INestApplicationContext) => Promise<number | void>,
): Promise<void> {
  process.env.RECOVERY_ENABLED = 'false';
  process.env.SEED_ON_BOOT = 'false';
  // Imported after the environment is prepared, since modules read it while loading.
  const { AppModule } = await import('../app.module');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    process.exitCode = (await command(app)) ?? 0;
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
}
