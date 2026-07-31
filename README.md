# ts-service-template

An opinionated TypeScript + Postgres service template. Fork it, rename it,
replace the example "tasks" slice with your domain — and inherit a toolchain
where the architecture is **enforced by machines, not by review comments**.

It ships a runnable HTTP API (Express) and a background worker sharing one
layered core, with every opinion below wired in and passing.

## Quick start

```sh
nvm use && npm install       # Node 22; also wires the git hooks
docker compose up -d         # local Postgres (major pinned to match pglite)
cp env.example .env          # loaded by the npm scripts (--env-file-if-exists)
npm run db:migrate
npm run api                  # http://localhost:3000/health
npm run worker               # stale-task sweeper, in another shell
npm run check                # the full quality gate
```

## What's baked in

### Layered architecture, lint-enforced (ADR-0002)

```
src/
  domain/    pure decision logic — relative imports only; no I/O, timers, process
  app/       use-cases over ports (interfaces) — tested against in-memory fakes
  infra/db/     the ONLY place SQL/ORM imports are legal; 100% per-file coverage
  infra/http/   Express surface; strict Zod at the edge, one error→status map
  api/ worker/  wiring shells: config + construction + signals, zero logic
  shared/    confined ambient access (see below)
```

Ambient capabilities are each confined to ONE module, so "where could this
happen?" always has a single answer:

| Capability    | Only allowed in                    | Enforced by              |
| ------------- | ---------------------------------- | ------------------------ |
| `process.env` | `src/shared/config.ts` (Zod-typed) | no-restricted-properties |
| Wall clock    | `src/shared/clock.ts`              | no-restricted-syntax     |
| `new pg.Pool` | `src/shared/db/pg-pool-factory.ts` | no-restricted-syntax     |
| SQL / ORM     | `src/**/db/**`                     | no-restricted-imports    |
| Randomness    | `node:crypto` (never Math.random)  | no-restricted-properties |

Plus: the layer boundaries themselves are import-banned (app/ ⇸ infra/ or
entrypoints, shared/ ⇸ app|infra, infra/ ⇸ entrypoints — each with probes),
import cycles banned, phantom (undeclared) dependency imports banned,
deterministic import order, `fetch()` without an AbortSignal banned in
production code, the `Number(x) || default` falsy-parse footgun banned, and
`*.testing.ts` helpers importable from tests only — db/ production code
included.

### Two-layer lint, and the linters are themselves tested

`npm run lint` = **oxlint** (fast "plausible but wrong" detectors: missing
throw, impossible comparisons, misrefactored `+=`) **then eslint**
(strictTypeChecked + the guardrails above). No `any`, no `!`, no `ts-ignore`,
no unsafe assertions; unused disable directives are errors and blanket
disables are banned.

Because ESLint flat config _replaces_ (not merges) same-rule options across
blocks, a refactor can silently drop a ban — so `src/eslint-guardrails.test.ts`
and `src/oxlint-guardrails.test.ts` write adversarial probe files and assert
every ban fires through the real configs, exemptions included (ADR-0003).

### Tests that exercise the real thing

- **Vitest + v8 coverage** with `perFile` thresholds — an aggregate can't hide
  an untested module. `src/**/db/**` and `src/domain/**` are gated at 100%;
  everything else has a 90% per-file floor. The template itself ships at 100%
  across the board — the floor's gap is deliberate fork headroom, and floors
  only ever move up (ADR-0003).
- **pglite**: db tests apply the _committed_ drizzle migrations to an embedded
  real Postgres — schema, constraints, and queries are proven, not mocked.
- **Row factories**: fixture rows are seeded from
  `src/infra/db/factories.testing.ts` — never by hand, and never by the writer
  a test is exercising — so a new column is one edit, not one per suite. (Where
  the write itself is the subject, the test still calls the repo.) Raw SQL in
  tests is lint-banned in every spelling that has a one-line typed form — the
  `sql` tag (bare or member), and a statement string or untagged template
  passed to any call, so `.execute`, `.query`, `.exec` and `sql.raw` are all
  covered while superagent's `.query('page=1')` is not. A statement assembled
  in a variable is out of reach of a syntactic rule and is not claimed. Two
  paths are exempted, each with no builder equivalent: the constraint-rejection
  cases
  whose invalid values the schema types cannot express, and the harness's own
  session setup. A contract test pins that every factory's bare defaults insert
  against the real migrated schema.
- **supertest** drives the full Express surface; **fast-check** property tests
  pin domain invariants.
- **Stryker mutation testing** (`npm run test:mutation`) scores whether the
  domain tests would actually notice a wrong answer.
- Wiring shells (entrypoints, live-db adapter) are coverage-excluded, each
  with a written justification in `vitest.config.ts` — logic is pulled out of
  shells, never waved through.

### Dead-code and dependency hygiene

**Knip** fails the build on unused files, exports, and dependencies.
**Renovate** keeps deps fresh (weekly grouped minors/patches, gated majors).
The Docker image installs `--omit=dev`; the phantom-dependency ban is what
makes that safe.

### Workflow guardrails

- `npm run check` — typecheck ∥ oxlint+eslint ∥ knip ∥ prettier, then the full
  suite with coverage. `check:fast` scopes tests to the diff vs origin/main.
- Git hooks (auto-wired on install): pre-push runs `check:fast`; commit-msg
  enforces conventional commits. CI (`.github/workflows/ci.yml`) is the real
  gate — quality (check + build), docker (the shipped image), and commitlint;
  require them all in branch protection.
- ADRs in `docs/adr/`; the PR template encodes "the PR body is the durable
  record".

## Forking checklist

1. Rename in `package.json` (`name`, `description`) and this README.
2. Replace the example slice: `domain/task.ts` → your model,
   `app/task-service.ts` → your use-cases, `infra/db/schema.ts` +
   `task-repo.ts` → your tables/queries, `infra/http/app.ts` → your routes.
   Delete what you don't need — knip will point at anything you orphaned.
3. Regenerate migrations from a clean slate if you changed the schema:
   delete `src/infra/db/migrations/*` and run `npm run db:generate`.
4. Extend `src/shared/config.ts` with your env knobs (it's the only place).
5. Adjust the mutation-test scope in `stryker.config.mjs` to your domain
   modules; adjust ADR-0002 if your layering genuinely differs.
6. Keep the ratchets: if a coverage floor blocks you, the answer is a test or
   an extracted shell with a justification — never a lowered number (ADR-0003).

## Scripts

| Script                                  | What                                          |
| --------------------------------------- | --------------------------------------------- |
| `check` / `check:fast` / `check:static` | the quality gates                             |
| `api` / `worker`                        | run the services (tsx)                        |
| `db:generate` / `db:migrate`            | drizzle-kit diff / apply committed migrations |
| `test` / `test:watch` / `test:changed`  | vitest with coverage / watch / diff-scoped    |
| `test:mutation`                         | Stryker over the domain core                  |
| `lint` / `lint:fix` / `format`          | oxlint+eslint / autofix / prettier            |
| `build`                                 | tsc → `dist/`                                 |
