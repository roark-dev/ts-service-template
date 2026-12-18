/**
 * The TaskRepo port implementation — the ONLY place task SQL lives
 * (SQL-confinement, lint-enforced). Typed against the driver-agnostic
 * PgDatabase handle so the same code runs on node-postgres in production and
 * pglite in tests. Fully covered against pglite (db/ carries the 100%
 * per-file coverage threshold in vitest.config.ts).
 */
import { and, asc, eq, isNull, lt } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { TaskRepo } from '../../app/task-service.js';
import type { Task } from '../../domain/task.js';
import { isoToMs, msToIso } from '../../shared/clock.js';
import { tasks } from './schema.js';

/** Driver-agnostic drizzle handle: node-postgres in prod, pglite in tests. */
export type Db = PgDatabase<PgQueryResultHKT>;

/**
 * `returning()` on a single-row write yields exactly one row; anything else is
 * a driver bug worth failing loudly on. Exported so the throw path is directly
 * testable — pglite can never produce it, and the db/ layer's 100% coverage
 * ratchet (vitest.config.ts) rightly refuses an untestable inline branch.
 */
export function requireRow<T>(rows: readonly T[]): T {
  const [row] = rows;
  if (row === undefined) throw new Error('expected exactly one returned row');
  return row;
}

function toTask(row: typeof tasks.$inferSelect): Task {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    createdAtMs: isoToMs(row.createdAt),
    updatedAtMs: isoToMs(row.updatedAt),
  };
}

export function createTaskRepo(db: Db, userId: string | null): TaskRepo {
  const live = isNull(tasks.deletedAt);
  const owned = and(live, userId === null ? isNull(tasks.userId) : eq(tasks.userId, userId));
  return {
    async insert(row) {
      const inserted = await db
        .insert(tasks)
        .values({
          userId,
          title: row.title,
          status: row.status,
          createdAt: msToIso(row.createdAtMs),
          updatedAt: msToIso(row.updatedAtMs),
        })
        .returning();
      return toTask(requireRow(inserted));
    },

    async getById(id) {
      const [row] = await db
        .select()
        .from(tasks)
        .where(and(owned, eq(tasks.id, id)))
        .limit(1);
      return row === undefined ? undefined : toTask(row);
    },

    async list(limit, offset = 0) {
      const rows = await db
        .select()
        .from(tasks)
        .where(owned)
        .orderBy(asc(tasks.createdAt), asc(tasks.id))
        .limit(limit)
        .offset(offset);
      return rows.map(toTask);
    },

    async setStatus(id, status, updatedAtMs, expected) {
      const [row] = await db
        .update(tasks)
        .set({ status, updatedAt: msToIso(updatedAtMs) })
        .where(and(owned, eq(tasks.id, id), eq(tasks.status, expected)))
        .returning();
      return row === undefined ? undefined : toTask(row);
    },

    // The worker sweeps all owners. No transport exposes this operation.
    async cancelStalePending(cutoffMs, updatedAtMs) {
      const rows = await db
        .update(tasks)
        .set({ status: 'canceled', updatedAt: msToIso(updatedAtMs) })
        .where(and(live, eq(tasks.status, 'pending'), lt(tasks.createdAt, msToIso(cutoffMs))))
        .returning({ id: tasks.id });
      return rows.length;
    },
  };
}
