/**
 * Mastra's PostgresStore on pglite, dialed through a real `pg.Pool` from the
 * shared factory (pglite-pool.testing.ts). The store runs on the same database
 * our committed migrations built, as it does in production.
 */
import { eq, ne } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pgSchema, pgTable, text } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENT_SCHEMA, createAgentStore } from './agent-store.js';
import { servePgPool, type TestPool } from './pglite-pool.testing.js';
import { createMigratedTestDb, type TestDb } from './pglite.testing.js';
import { member } from './schema.js';

// Mastra's own thread table, described for the query builder only.
const columns = { id: text('id'), resourceId: text('resourceId') };
const mastraThreads = pgSchema(AGENT_SCHEMA).table('mastra_threads', columns);
const publicThreads = pgTable('mastra_threads', columns);
const referentialConstraints = pgSchema('information_schema').table('referential_constraints', {
  name: text('constraint_name'),
  schema: text('constraint_schema'),
  referencedSchema: text('unique_constraint_schema'),
});

let testDb: TestDb;
let served: TestPool;

beforeAll(async () => {
  testDb = await createMigratedTestDb();
  served = await servePgPool(testDb.client);
}, 30_000);

afterAll(async () => {
  await served.close();
  await testDb.close();
});

describe('createAgentStore', () => {
  it('creates its tables in the dedicated mastra schema, beside our migrations', async () => {
    await createAgentStore(served.pool).init();
    const db = drizzle(served.pool);

    expect(AGENT_SCHEMA).toBe('mastra');
    expect(await db.select().from(mastraThreads)).toEqual([]);
    // Nothing leaks into public, where our Drizzle migrations own every table…
    await expect(db.select().from(publicThreads)).rejects.toThrow();
    // …and those tables are untouched.
    expect(await db.select({ id: member.id }).from(member)).toEqual([]);
  });

  it('shares no foreign keys with app tables: the agent owns its data', async () => {
    await createAgentStore(served.pool).init();
    const db = drizzle(served.pool);
    const fk = referentialConstraints;
    // Positive control: the query does see our own foreign keys.
    expect(await db.select({ name: fk.name }).from(fk).where(eq(fk.schema, 'public'))).not.toEqual(
      [],
    );
    const crossing = await db
      .select({ name: fk.name })
      .from(fk)
      .where(ne(fk.schema, fk.referencedSchema));
    expect(crossing).toEqual([]);
  });
});
