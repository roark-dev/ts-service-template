/**
 * The ONE place a `pg.Pool` may be constructed. Per-module pools drift: each
 * invents its own `max`/timeout wiring and forgets the async `'error'`
 * listener discipline. An ESLint rule (eslint.config.mjs, "pg.Pool
 * confinement") bans `new pg.Pool(...)` / `new Pool(...)` everywhere EXCEPT
 * this module, so a new per-module pool can no longer be added by accident.
 *
 * This module lives under `src/shared/db/` — inside the SQL-confinement
 * exemption glob (`src/**\/db/**`) — so it may import `pg` like any other db/
 * module.
 */
import pg from 'pg';

export interface PgPoolOptions {
  readonly connectionString: string;
  /** Max pool size; pg's own default (10) applies when omitted. */
  readonly max?: number;
  /**
   * Time (ms) to wait for a NEW pooled connection before erroring; pg's
   * default (0 = wait forever) applies when omitted. Passed through as
   * node-postgres' `connectionTimeoutMillis`.
   */
  readonly connectionTimeoutMs?: number;
  /**
   * Per-statement timeout (ms), applied to every pooled connection. Passed
   * through as the Postgres `statement_timeout`.
   */
  readonly statementTimeoutMs?: number;
  /**
   * Handler for the pool's async `'error'` event: a Pool emits `'error'` for a
   * backend/network failure on one of its idle clients; with no listener, Node
   * treats it as an uncaught exception and crashes. Optional because a
   * one-shot runner (e.g. the migration entrypoint) has no long-lived caller
   * to hand a listener to — every RESIDENT service must supply one.
   */
  readonly onError?: (err: Error) => void;
}

/**
 * Construct a `pg.Pool` with the shared timeout/error-listener conventions.
 * `exactOptionalPropertyTypes` means each pg option is spread in only when
 * present, so an omitted value falls through to pg's own default rather than
 * an explicit `undefined` overriding it.
 */
export function createPgPool(options: PgPoolOptions): pg.Pool {
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    ...(options.max === undefined ? {} : { max: options.max }),
    ...(options.connectionTimeoutMs === undefined
      ? {}
      : { connectionTimeoutMillis: options.connectionTimeoutMs }),
    ...(options.statementTimeoutMs === undefined
      ? {}
      : { statement_timeout: options.statementTimeoutMs }),
  });
  if (options.onError !== undefined) pool.on('error', options.onError);
  return pool;
}
