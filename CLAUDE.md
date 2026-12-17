# CLAUDE.md

<!-- TEMPLATE NOTE: replace this first section with your project's actual goal
     when you fork. Everything below it is the standing discipline and stays. -->

## Project

A full-stack TypeScript + Postgres template. Read `AGENTS.md` for the web rules. The example vertical slice is a "tasks"
resource; replace it with your real domain.

## Architecture digest (binding; details in docs/adr/)

- Layers: `domain/` (pure) ← `app/` (use-cases over ports) ← `infra/`
  (db + http adapters) ← `api/worker/mcp/` (wiring shells). Dependencies point
  left only — lint-enforced, probe-tested (ADR-0002).
- `domain/` is pure: relative imports only, no I/O, no timers, no
  `process`; time and randomness are passed in as values.
- Ambient access is confined: `process.env` only in `src/shared/config.ts`,
  `Date.now()`/`new Date()` only in `src/shared/clock.ts`, `new pg.Pool` only
  in `src/shared/db/pg-pool-factory.ts`, SQL/ORM imports only in
  `src/**/db/**` (which carries a 100% per-file coverage threshold).
- Validate at every edge with strict Zod schemas; map typed errors to HTTP
  statuses through the shared registry. Use tRPC for task requests.
- Logging via pino (`shared/logger.ts`), never `console`.
- Domain ids are prefixed text, `{prefix}_{uuidv7}` (`tsk_…`): the column
  uses `prefixedId` + `idFormat` in `infra/db/schema.ts`, the type is
  `Id<P>` from `domain/id.ts`, the edge schema is `prefixedId` from
  `shared/id.ts` (ADR-0006).

## Development workflow

- **TDD.** Tests first for any behavior change; `fast-check` property tests
  for domain invariants. Domain tests are plain-object scenarios, app tests
  use in-memory fakes, db tests run the real committed migrations on pglite,
  HTTP tests go through supertest.
- **Seed rows through the factories** in `src/infra/db/factories.testing.ts`,
  never raw SQL (lint-banned in tests in every spelling that has a one-line
  typed form) and never the writer a test is exercising — where the write IS
  the subject, call the repo.
  Add a table's factory there when a second suite needs it, and
  keep its defaults fixed — a hidden counter makes outcomes depend on test
  order. `factories.testing.test.ts` pins that bare defaults still insert.
- **Done = `npm run check` green** (typecheck + oxlint + eslint + knip +
  prettier + full test suite with coverage ratchets). `npm run check:fast`
  scopes tests to the diff vs origin/main for quick iteration.
- **Never suppress a rule** (`any`, `!`, `ts-ignore`, disable comments) to get
  green — fix the type or the design. Ratchets (coverage thresholds, lint
  bans) defend a reached state: never lower one (ADR-0003).
- Schema changes: edit `src/infra/db/schema.ts`, then `npm run db:generate`,
  and commit the generated migration with the change. Tests apply committed
  migrations, never the schema directly.
- Conventional commits (commitlint enforces). The PR body is the durable
  record: key decisions, verified facts, measured numbers. Decisions that
  outlive the PR get an ADR in `docs/adr/`.
- Simplicity is key: the simplest design that works, guardrail over feature,
  one layer changed against a known-good rest of the system.
