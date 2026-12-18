/**
 * Serves a pglite database over the Postgres wire protocol on a private Unix
 * socket and dials it with a real `pg.Pool` from the shared factory. For code
 * that takes a pool rather than a drizzle handle (Mastra's PostgresStore), so
 * it runs against the same pinned Postgres as every other db test.
 *
 * pglite is single-connection: pglite-socket queues queries from every
 * connection through it, so the pool's connections interleave safely.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import type pg from 'pg';
import { createPgPool } from '../../shared/db/pg-pool-factory.js';

export interface TestPool {
  readonly pool: pg.Pool;
  /** Ends the pool, stops the socket server and removes the socket directory. */
  readonly close: () => Promise<void>;
}

export async function servePgPool(client: PGlite): Promise<TestPool> {
  const dir = mkdtempSync(path.join(tmpdir(), 'pglite-'));
  // libpq's naming convention: a socket directory plus `.s.PGSQL.<port>`.
  const server = new PGLiteSocketServer({
    db: client,
    path: path.join(dir, '.s.PGSQL.5432'),
    maxConnections: 10,
  });
  await server.start();
  const pool = createPgPool({
    connectionString: `postgresql://postgres@localhost/postgres?host=${encodeURIComponent(dir)}`,
  });
  return {
    pool,
    close: async () => {
      await pool.end();
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
