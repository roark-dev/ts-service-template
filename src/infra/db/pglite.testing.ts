/**
 * pglite test-DB setup, a `.testing.ts` test-support module. Lives in the db/
 * layer because the SQL-confinement ratchet forbids importing pglite/drizzle
 * outside the db query layer; app/infra tests that need a real database import
 * THIS helper rather than the driver directly, keeping the ban intact. It
 * applies the exact committed migrations production applies, so every db test
 * exercises the real schema on the pinned Postgres major.
 *
 * pglite heaps are native (WASM) memory the GC never reclaims — always close()
 * a test DB when its test finishes, or a heavy file stacks up heaps.
 */
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

const migrationsFolder = fileURLToPath(new URL('./migrations', import.meta.url));

export interface TestDb {
  readonly client: PGlite;
  readonly db: PgliteDatabase;
  readonly close: () => Promise<void>;
}

export async function createMigratedTestDb(): Promise<TestDb> {
  const client = new PGlite();
  await client.query("set time zone 'UTC'");
  const db = drizzle(client);
  await migrate(db, { migrationsFolder });
  return {
    client,
    db,
    close: async () => {
      // close() throws on a second call; guard so tests that close explicitly
      // don't trip a double-close in a shared afterEach.
      if (!client.closed) await client.close();
    },
  };
}
