import { sql } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
/**
 * Schema tests on pglite: the committed drizzle-kit migrations must apply
 * cleanly to an empty database of the pinned Postgres major, the enum must
 * stay in lockstep with the domain tuple, and the constraints that protect
 * ingestion (NOT NULL, enum membership) must actually reject bad rows.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TASK_STATUSES } from '../../domain/task.js';
import { createMigratedTestDb, type TestDb } from './pglite.testing.js';
import { account, member, session, verification, taskStatus, tasks } from './schema.js';

let testDb: TestDb;

beforeAll(async () => {
  testDb = await createMigratedTestDb();
});

afterAll(async () => {
  await testDb.close();
});

/**
 * Drizzle wraps Postgres errors (the real error rides on `cause`), so match
 * the pattern anywhere along the cause chain.
 */
async function expectDbError(query: Promise<unknown>, pattern: RegExp): Promise<void> {
  await expect(query).rejects.toSatisfy(
    (thrown: unknown) => {
      const messages: string[] = [];
      let current: unknown = thrown;
      while (current instanceof Error) {
        messages.push(current.message);
        current = current.cause;
      }
      return pattern.test(messages.join('\n'));
    },
    `expected rejection matching ${String(pattern)}`,
  );
}

describe('migrations', () => {
  it('uses member as the only identity table', async () => {
    const result = await testDb.client.query(`
      select table_name from information_schema.tables
      where table_schema = 'public' and table_name in ('user', 'users', 'member', 'members')
    `);
    expect(result.rows).toEqual([{ table_name: 'member' }]);
  });

  it('the task_status enum stays in lockstep with the domain tuple', () => {
    expect(taskStatus.enumValues).toEqual([...TASK_STATUSES]);
  });

  it('a typed insert round-trips, with the id defaulted by the database', async () => {
    const [row] = await testDb.db
      .insert(tasks)
      .values({
        title: 'round trip',
        status: 'pending',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      })
      .returning();
    // `tsk_` plus a uuidv7: the version nibble opens the third uuid group.
    expect(row?.id).toMatch(/^tsk_[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(row?.title).toBe('round trip');
    expect(row?.status).toBe('pending');
  });

  it('rejects an id without the tsk_ prefix', async () => {
    await expectDbError(
      testDb.db.execute(
        sql`insert into tasks (id, title, status, created_at, updated_at) values ('00000000-0000-4000-8000-000000000001', 't', 'pending', now(), now())`,
      ),
      /violates check constraint "tasks_id_format"/,
    );
  });

  it('rejects a NULL title', async () => {
    await expectDbError(
      testDb.db.execute(
        sql`insert into tasks (title, status, created_at, updated_at) values (null, 'pending', now(), now())`,
      ),
      /null value|not-null/i,
    );
  });

  it('rejects a status outside the enum', async () => {
    await expectDbError(
      testDb.db.execute(
        sql`insert into tasks (title, status, created_at, updated_at) values ('t', 'paused', now(), now())`,
      ),
      /invalid input value for enum/i,
    );
  });
});

it('indexes each lookup and cascades account data when a member is removed', () => {
  for (const table of [account, session, tasks]) {
    const config = getTableConfig(table);
    expect(config.indexes[0]?.config.columns[0]).toMatchObject({ name: 'user_id' });
    expect(config.foreignKeys[0]?.reference().foreignTable).toBe(member);
    expect(config.foreignKeys[0]?.onDelete).toBe('cascade');
  }
  expect(getTableConfig(verification).indexes[0]?.config.columns[0]).toMatchObject({
    name: 'identifier',
  });
});
