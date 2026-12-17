/**
 * Contract test for the test-row factories.
 *
 * The promise every factory makes: call it with no arguments and you get a row
 * that inserts cleanly against the REAL migrated schema. A default that
 * violates a NOT NULL, an enum, or a CHECK would otherwise surface as a
 * baffling failure deep inside whatever unrelated suite happened to seed a row
 * — this file is where it fails instead, loudly and next to the defaults.
 *
 * It also pins the two design decisions a future edit is most likely to undo:
 * overrides win over defaults, and defaults are FIXED rather than
 * auto-varying (see the factories module header for why).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isoToMs, msToIso } from '../../shared/clock.js';
import { insertTask } from './factories.testing.js';
import { createMigratedTestDb, type TestDb } from './pglite.testing.js';
import { tasks } from './schema.js';
import { requireRow } from './task-repo.js';

let testDb: TestDb;

beforeAll(async () => {
  testDb = await createMigratedTestDb();
});

beforeEach(async () => {
  await testDb.db.delete(tasks);
});

afterAll(async () => {
  await testDb.close();
});

describe('insertTask', () => {
  it('inserts the bare defaults against the real migrated schema', async () => {
    const row = await insertTask(testDb.db);

    expect(row.id).toMatch(/^tsk_[0-9a-f-]{36}$/);
    const persisted = await testDb.db.select().from(tasks);
    const only = requireRow(persisted);
    // Compared as a whole ROW, not field by field: a column added to the schema
    // and missed by the factory has to fail here, and a `toMatchObject` on a
    // hand-listed subset would sail straight past it. The timestamps are the
    // one deliberate exception — a raw select hands back the Postgres wire
    // rendering (`2026-01-01 00:00:00+00`) while insertTask normalizes to ISO,
    // so they are compared as instants just below.
    expect(persisted).toEqual([{ ...row, createdAt: only.createdAt, updatedAt: only.updatedAt }]);
    expect(isoToMs(only.createdAt)).toBe(isoToMs(row.createdAt));
    expect(isoToMs(only.updatedAt)).toBe(isoToMs(row.updatedAt));
  });

  it('applies overrides over the defaults, leaving the rest intact', async () => {
    const row = await insertTask(testDb.db, { title: 'explicit title', status: 'done' });

    expect(row.title).toBe('explicit title');
    expect(row.status).toBe('done');
    // The untouched timestamp defaults still come through as a matched pair.
    expect(row.createdAt).toBe(row.updatedAt);
  });

  it('returns timestamps in the ISO spelling the caller passed, not the pg wire format', async () => {
    // Postgres renders a timestamptz as `2025-06-15 15:06:40+00` on the way
    // back out. Without the normalization in insertTask, this reads as a
    // baffling near-miss: same instant, different string.
    const createdAt = msToIso(1_750_000_000_000);
    const row = await insertTask(testDb.db, { createdAt });

    expect(row.createdAt).toBe(createdAt);
    expect(isoToMs(row.createdAt)).toBe(1_750_000_000_000);

    // The divergence from what a raw select returns is deliberate, so pin it:
    // dropping the normalization as a "simplification" must fail here rather
    // than quietly hand every fork the wire format back.
    const only = requireRow(await testDb.db.select().from(tasks));
    expect(only.createdAt).not.toBe(createdAt);
    expect(isoToMs(only.createdAt)).toBe(1_750_000_000_000);
  });

  it('defaults are fixed, so two bare calls differ only in the db-assigned id', async () => {
    const first = await insertTask(testDb.db);
    const second = await insertTask(testDb.db);

    expect(second.id).not.toBe(first.id);
    expect({ ...second, id: first.id }).toEqual(first);
  });
});
