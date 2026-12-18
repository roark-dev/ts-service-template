/**
 * Thin real-Postgres adapter: shared pool factory → drizzle handle. Logic-free
 * by design and coverage-excluded (vitest.config.ts): pglite — the test
 * driver — exposes no wire protocol for `pg` to dial, so unit-covering this
 * file would mean faking the driver it exists to wrap. Every query behind it
 * is proven on pglite via task-repo.test.ts / schema.test.ts.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { createPgPool, type PgPoolOptions } from '../../shared/db/pg-pool-factory.js';
import type { Db } from './task-repo.js';

export interface LiveDb {
  readonly db: Db;
  /** The same pool, for adapters that take one (the agent's memory store). */
  readonly pool: pg.Pool;
  readonly close: () => Promise<void>;
}

export function connectLiveDb(options: PgPoolOptions): LiveDb {
  const pool = createPgPool(options);
  return {
    db: drizzle(pool),
    pool,
    close: async () => pool.end(),
  };
}
