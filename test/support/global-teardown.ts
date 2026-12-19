import type { MongoMemoryReplSet } from 'mongodb-memory-server';

export default async function globalTeardown(): Promise<void> {
  await (globalThis as { __MONGO_REPL_SET__?: MongoMemoryReplSet }).__MONGO_REPL_SET__?.stop();
}
