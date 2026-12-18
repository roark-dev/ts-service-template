# Project rules

<!-- TEMPLATE NOTE: replace this first section with your project's actual goal
     when you fork. Everything below it is the standing discipline and stays. -->

## Project

A full-stack TypeScript + Postgres template. The example vertical slice is a "tasks"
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
- Table rules (timestamps, soft delete) live in `src/infra/db/AGENTS.md`.
- The LLM agent lives in `src/infra/agent/` (ADR-0007). Only that module
  imports Mastra; everything else reaches it through `index.ts`
  (`AgentRuntime`). Tools call app/ use cases and read the user from
  `requestContext`, never from the model's input.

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

## Tooling

Read `docs/adr/` for decisions.
Run commands from the repository root with Node 22.22.2 or later in the 22 series.
Use one npm install and one lockfile. Keep the generated route tree and SQL migrations in Git.

## Web app

- Use React 19.3.1, TanStack Start 1.170.1, Router 1.171.0, Query 5.108.7,
  Zustand 5.1.0, tRPC 11.36.15 and Better Auth 1.7.30.
  Keep the pins in this file and `package.json` in sync.
- Use **Tailwind CSS 4.3.5**. Use CSS theme variables in `web/src/styles.css`.
  Use the local shadcn components in `components/ui` first. Use Radix for
  keyboard and focus behavior, Lucide for icons and CVA for variants.
  Use token classes. Avoid inline styles, arbitrary values and Tailwind 3 config.
- Keep motion quick and cheap. Lint bans `ease-in`, durations and delays over
  300ms, scales below `scale-95`, keyframe `animate-*` except `animate-spin`,
  and transitions other than transform, opacity and colors. Never write
  styles or CSS variables from JavaScript. Keep `@keyframes` out of `styles.css`.
- Motion comes from the theme in `web/src/styles.css`. `ease-out` and the default
  transition curve are strong, `hover:` fires only on fine pointers, reduced motion
  keeps fades but snaps movement, and `animate-spin` runs at 700ms.
  Buttons press with `active:scale-97`. `web/src/styles.test.ts` pins each default.
- Size controls with the control tokens: `h-control`, `h-control-sm`, `size-control`
  and `px-control-x`. Lint bans `h-7` and up or `size-7` and up in `components/ui`,
  and any `h-N` or `size-N` in the `className` of a shared component. Add a size
  variant to the component instead. Shadows use `shadow-raised`, `shadow-overlay`
  or `shadow-modal`; lint bans every other `shadow-*`.
- Show focus with `focus-ring`. Its width, offset and colour are tokens in
  `styles.css`. Lint bans hand-written `ring-*` and `outline-*` except `outline-none`.
- Put a feature in `web/src/features/<name>`. Add layers as needed.
  Its `index.ts` only re-exports its public interface. Import other features
  through that file. Keep the dependency graph acyclic.
- Keep business rules in `logic/`. Use pure functions and test each branch.
  Keep React and I/O out. Logic can use other logic.
- Use `stores/` for client UI state. Stores can use logic and other stores.
  Use only `createUiStore`. Mount its provider in the route tree. Select one
  field per selector. Call `set` inside named actions only. Keep API data in Query.
- Put reusable React behavior in `hooks/`. Hooks can use logic, stores and
  hooks. Files in `components/` render props and may use logic and components.
  Compose them in `routes/`. Each router instance owns its Query client.
- Only `web/src/lib/useMountEffect.ts` may call `useEffect`, with `[]`.
  Use `useMountEffect(setup)` only for external setup tied to a mount.
  Return cleanup for resources. Setup must tolerate Strict Mode replay.
  In a feature, call it from `hooks/`. Derive values during render.
  Handle user actions in event handlers.
  Use route loaders and TanStack Query for server data. Use
  `useSyncExternalStore` for subscriptions to external stores.
- Keep application requests in `web/src/api/`. Use tRPC with the server's
  `AppRouter` type. Use the Better Auth client for its protocol. Pass abort
  signals to queries. Parse external data with Zod. Use shared schemas and
  React Hook Form with Zod resolvers. Read validated settings through
  `web/src/env.ts` and the Vite config. Keep secrets out of browser settings.
- Log only through `lib/logger.ts`. Track events only through
  `lib/analytics.ts`. Keep input masking on. Mark sensitive rendered text
  with `data-private`. Give every form control and icon button an accessible name.

## Checks

Write failing tests first. Run `npm run check`, then `npm run build` and
`npm run test:e2e` with a disposable `TEST_DATABASE_URL`. See the README.
Each logic and store file needs 90% coverage. Each hook file needs 80%.
Cover rendering in Playwright. Check new entry routes with cold loads and
the scoped axe rules. Keep each initial load under 200 KiB of gzip JavaScript.
Use the repository lint probes when you add guardrails. Fix violations at the source.
