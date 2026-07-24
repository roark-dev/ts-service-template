// Constructing a pg.Pool does not dial the database (connections are lazy),
// so the factory's wiring is unit-testable without a live Postgres.
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createPgPool } from './pg-pool-factory.js';

const CONN = 'postgres://user:pass@localhost:5432/app';

describe('createPgPool', () => {
  it('constructs a pg.Pool with only the connection string (pg defaults apply)', async () => {
    const pool = createPgPool({ connectionString: CONN });
    expect(pool).toBeInstanceOf(pg.Pool);
    expect(pool.options.max).toBe(10); // pg's own default, not an override
    await pool.end();
  });

  it('passes through explicit sizing and timeout options', async () => {
    const pool = createPgPool({
      connectionString: CONN,
      max: 3,
      connectionTimeoutMs: 2_000,
      statementTimeoutMs: 5_000,
    });
    expect(pool.options.max).toBe(3);
    expect(pool.options.connectionTimeoutMillis).toBe(2_000);
    expect(pool.options.statement_timeout).toBe(5_000);
    await pool.end();
  });

  it('wires the async error listener so an idle-client failure cannot crash the process', async () => {
    const seen: Error[] = [];
    const pool = createPgPool({ connectionString: CONN, onError: (err) => seen.push(err) });
    pool.emit('error', new Error('backend died'));
    expect(seen).toHaveLength(1);
    expect(seen[0]?.message).toBe('backend died');
    await pool.end();
  });
});
