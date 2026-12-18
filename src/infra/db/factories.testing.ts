/**
 * Shared test-row factories — the ONE place a seeded row's shape is spelled
 * out.
 *
 * Without this module, every suite that needs a row on disk invents its own
 * way to put one there: a raw `insert into tasks (…) values (…)` string, a
 * fully spelled-out drizzle literal, or a file-private `seedTask` helper
 * duplicated into the next file that needs it. All three encode the column
 * list at the call site, so adding a NOT NULL column means editing every one
 * of them — and the raw-SQL variant does not even fail to compile, it fails at
 * runtime, in a suite that is about something else entirely. Seeding goes
 * through a factory instead: add the column here, once. The raw-SQL half of
 * that is lint-enforced (`no-restricted-syntax` on `sql` tagged templates in
 * test files, eslint.config.mjs — probe: src/eslint-guardrails.test.ts).
 *
 * WHY IT LIVES IN db/: SQL confinement lint-bans `drizzle-orm` imports outside
 * `src/**\/db/**`, so anything holding a table reference must sit in a db/
 * module. WHY `.testing.ts`: that suffix is load-bearing — it marks the module
 * dev-dep-allowed (`import-x/no-extraneous-dependencies`), banned from
 * production imports (a write-capable seeder must never be reachable from the
 * running service), and coverage-excluded (vitest.config.ts), so these
 * fixtures do not sit under the db/ 100% threshold.
 *
 * CONTRACT — every factory returns a row that inserts cleanly against the real
 * migrated schema with no arguments. factories.testing.test.ts pins exactly
 * that, so a default violating a constraint fails there rather than inside an
 * unrelated suite. `$inferInsert` already makes a missing NOT NULL column or a
 * bad enum member a compile error; what the contract test adds on top is the
 * half tsc cannot see — CHECK and UNIQUE constraints, and drift between the
 * schema and the committed migrations the tests actually apply.
 *
 * DEFAULTS ARE FIXED, NOT AUTO-VARYING. A hidden per-call counter (`task 1`,
 * `task 2`, …) would make a test's outcome depend on how many factory calls
 * ran before it — i.e. on file and test order. A test that seeds more than one
 * distinguishable row passes the distinguishing field explicitly, which also
 * keeps the value a reader cares about visible at the call site.
 *
 * TIMESTAMPS ARE A FIXED INSTANT, never `new Date()`: wall-clock reads are
 * lint-banned outside shared/clock.ts, and a moving default would make any
 * time-windowed query test pass or fail depending on when the suite ran.
 * Callers that care about ordering or a cutoff pass `msToIso(…)` explicitly.
 *
 * Builders stay module-private until a test genuinely needs to build a row
 * without inserting it — knip fails the build on an export nobody consumes.
 * Export one the moment there is a caller, not before.
 */
import { isoToMs, msToIso } from '../../shared/clock.js';
import { tasks } from './schema.js';
import { type Db, requireRow } from './task-repo.js';

/** The insert shape of a table, as drizzle infers it from the schema. */
type Insert<T extends { $inferInsert: unknown }> = T['$inferInsert'];

/**
 * The instant every timestamp default derives from. Any fixed, obviously
 * synthetic date works; what matters is that it never moves.
 */
const FACTORY_TS = '2026-01-01T00:00:00.000Z';

function makeTask(overrides: Partial<Insert<typeof tasks>> = {}): Insert<typeof tasks> {
  return {
    title: 'seeded task',
    status: 'pending',
    createdAt: FACTORY_TS,
    updatedAt: FACTORY_TS,
    ...overrides,
  };
}

/**
 * Seeds one `tasks` row and returns it — `id` is db-assigned, so returning the
 * row is what lets a caller assert against it afterwards.
 *
 * Deliberately NOT routed through `createTaskRepo(...).insert`: a fixture
 * seeded by the very writer a test is exercising cannot distinguish "the read
 * is wrong" from "the write is wrong". The repo's own write path is tested in
 * task-repo.test.ts, where it is the subject rather than the setup. (It does
 * borrow `requireRow` from that module — a loud one-line throw guard, itself
 * unit-tested there — rather than duplicating it.)
 *
 * TIMESTAMPS ARE NORMALIZED BACK TO ISO on the way out. `returning()` hands
 * back the Postgres wire rendering of a timestamptz — `2025-06-15 15:06:40+00`,
 * and dependent on the session TimeZone — so a caller that seeded `msToIso(T0)`
 * and then asserts on `row.createdAt` would fail against a string that differs
 * only in format. Same instant, one spelling: the one every other seam in this
 * codebase speaks.
 *
 * The cost of that, stated plainly: a returned row is no longer string-equal
 * to what a raw `select()` yields for the same row (the contract test pins
 * both sides of this), and since the round trip goes through epoch
 * milliseconds, a sub-millisecond timestamp is truncated — Postgres keeps
 * microseconds, this does not. Neither matters for fixture rows at a fixed
 * instant; both would matter to a fork whose factory seeds µs precision.
 */
export async function insertTask(
  db: Db,
  overrides: Partial<Insert<typeof tasks>> = {},
): Promise<typeof tasks.$inferSelect> {
  const inserted = requireRow(await db.insert(tasks).values(makeTask(overrides)).returning());
  return {
    ...inserted,
    createdAt: msToIso(isoToMs(inserted.createdAt)),
    updatedAt: msToIso(isoToMs(inserted.updatedAt)),
    deletedAt: inserted.deletedAt === null ? null : msToIso(isoToMs(inserted.deletedAt)),
  };
}
