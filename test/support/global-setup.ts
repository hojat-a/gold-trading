import { MongoMemoryReplSet } from 'mongodb-memory-server';

/**
 * Transactions need a replica set. Unless MONGO_URI_TEST points at one, a throw-away
 * single-node replica set is started for the test run.
 */
export default async function globalSetup(): Promise<void> {
  if (process.env.MONGO_URI_TEST) return;
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  (globalThis as { __MONGO_REPL_SET__?: MongoMemoryReplSet }).__MONGO_REPL_SET__ = replSet;
  process.env.MONGO_URI_TEST = replSet.getUri();
}
