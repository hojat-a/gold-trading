import { SeedService } from '../modules/seed/seed.service';
import { runCli } from './cli-context';

/** Usage: npm run seed */
void runCli(async (app) => {
  const created = await app.get(SeedService).seed();
  console.log(`Seed complete: ${created} user(s) created.`);
});
