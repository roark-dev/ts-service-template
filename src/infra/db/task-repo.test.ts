import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TaskRepo } from '../../app/task-service.js';
import { msToIso } from '../../shared/clock.js';
import { insertTask } from './factories.testing.js';
import { createMigratedTestDb, type TestDb } from './pglite.testing.js';
import { tasks } from './schema.js';
import { createTaskRepo, requireRow } from './task-repo.js';

let testDb: TestDb;
let repo: TaskRepo;

beforeAll(async () => {
  testDb = await createMigratedTestDb();
  repo = createTaskRepo(testDb.db, null);
});

beforeEach(async () => {
  await testDb.db.delete(tasks);
});

afterAll(async () => {
  await testDb.close();
});

const T0 = 1_750_000_000_000;

describe('requireRow', () => {
  it('returns the single row and throws on an empty set (driver-bug guard)', () => {
    expect(requireRow(['only'])).toBe('only');
    expect(() => requireRow([])).toThrow(/expected exactly one returned row/);
  });
});

describe('insert', () => {
  it('persists a row and returns it with a db-assigned id and ms timestamps', async () => {
    const task = await repo.insert({
      title: 'write the repo test',
      status: 'pending',
      createdAtMs: T0,
      updatedAtMs: T0,
    });
    expect(task.id).toMatch(/^tsk_[0-9a-f-]{36}$/);
    expect(task.title).toBe('write the repo test');
    expect(task.status).toBe('pending');
    expect(task.createdAtMs).toBe(T0);
    expect(task.updatedAtMs).toBe(T0);
  });
});

describe('getById', () => {
  it('maps a seeded row to the domain shape and returns undefined for a missing id', async () => {
    const seeded = await insertTask(testDb.db, {
      title: 'find me',
      createdAt: msToIso(T0),
      updatedAt: msToIso(T0),
    });

    // Asserted against literals, not against the writer's own output: comparing
    // getById to repo.insert's return value would run both sides through the
    // same toTask mapping, so a wrong mapping would agree with itself.
    await expect(repo.getById(seeded.id)).resolves.toEqual({
      id: seeded.id,
      title: 'find me',
      status: 'pending',
      createdAtMs: T0,
      updatedAtMs: T0,
    });
    await expect(repo.getById('tsk_00000000-0000-4000-8000-000000000000')).resolves.toBeUndefined();
  });
});

describe('list', () => {
  it('orders by creation time and honors the limit', async () => {
    // Seeded through the factory, not repo.insert: these rows are the setup,
    // not the subject — a read test that seeds with the writer under test
    // cannot tell a broken read from a broken write. Both fields the assertion
    // reads (title) or the query orders by (createdAt) are spelled out; every
    // other column stays on the factory default.
    await insertTask(testDb.db, { title: 'second', createdAt: msToIso(T0 + 10) });
    await insertTask(testDb.db, { title: 'first', createdAt: msToIso(T0) });
    await insertTask(testDb.db, { title: 'third', createdAt: msToIso(T0 + 20) });

    const titles = (await repo.list(2)).map((t) => t.title);
    expect(titles).toEqual(['first', 'second']);
    expect((await repo.list(2, 2)).map((task) => task.title)).toEqual(['third']);
  });
});

describe('setStatus', () => {
  it('updates status and updatedAt, leaving createdAt untouched', async () => {
    const seeded = await insertTask(testDb.db, {
      title: 'move me',
      createdAt: msToIso(T0),
      updatedAt: msToIso(T0),
    });

    const updated = await repo.setStatus(seeded.id, 'in_progress', T0 + 500, 'pending');
    expect(updated).toEqual({
      id: seeded.id,
      title: 'move me',
      status: 'in_progress',
      createdAtMs: T0,
      updatedAtMs: T0 + 500,
    });
  });

  it('does not overwrite a terminal state after a stale read', async () => {
    const task = await insertTask(testDb.db, { status: 'canceled' });
    await expect(repo.setStatus(task.id, 'in_progress', T0, 'pending')).resolves.toBeUndefined();
    await expect(repo.getById(task.id)).resolves.toMatchObject({ status: 'canceled' });
  });

  it('returns undefined for a missing id', async () => {
    await expect(
      repo.setStatus('tsk_00000000-0000-4000-8000-000000000000', 'done', T0, 'pending'),
    ).resolves.toBeUndefined();
  });
});

describe('cancelStalePending', () => {
  it('cancels only pending rows created strictly before the cutoff', async () => {
    // Three rows differing in exactly the two fields the cutoff reads:
    // createdAt (before/after) and status (pending or not).
    const stale = await insertTask(testDb.db, {
      title: 'stale pending',
      status: 'pending',
      createdAt: msToIso(T0 - 1),
    });
    const fresh = await insertTask(testDb.db, {
      title: 'fresh pending',
      status: 'pending',
      createdAt: msToIso(T0),
    });
    const staleButDone = await insertTask(testDb.db, {
      title: 'stale but done',
      status: 'done',
      createdAt: msToIso(T0 - 1),
    });

    await expect(repo.cancelStalePending(T0, T0 + 100)).resolves.toBe(1);

    await expect(repo.getById(stale.id)).resolves.toMatchObject({
      status: 'canceled',
      updatedAtMs: T0 + 100,
    });
    await expect(repo.getById(fresh.id)).resolves.toMatchObject({ status: 'pending' });
    await expect(repo.getById(staleButDone.id)).resolves.toMatchObject({ status: 'done' });
  });

  it('returns 0 when nothing qualifies', async () => {
    await expect(repo.cancelStalePending(T0, T0)).resolves.toBe(0);
  });
});

it('does not list, return or change unassigned tasks for another owner', async () => {
  const unassigned = await insertTask(testDb.db);
  const other = createTaskRepo(testDb.db, 'other');
  await expect(other.list(10)).resolves.toEqual([]);
  await expect(other.getById(unassigned.id)).resolves.toBeUndefined();
  await expect(other.setStatus(unassigned.id, 'done', T0, 'pending')).resolves.toBeUndefined();
});

it('ignores a soft-deleted task: not listed, returned, changed or swept', async () => {
  // Pending and created before the cutoff, so only deleted_at keeps it out of
  // the stale sweep.
  const deleted = await insertTask(testDb.db, {
    status: 'pending',
    createdAt: msToIso(T0 - 1),
    deletedAt: msToIso(T0),
  });
  await expect(repo.list(10)).resolves.toEqual([]);
  await expect(repo.getById(deleted.id)).resolves.toBeUndefined();
  await expect(repo.setStatus(deleted.id, 'in_progress', T0, 'pending')).resolves.toBeUndefined();
  await expect(repo.cancelStalePending(T0, T0 + 100)).resolves.toBe(0);
});
