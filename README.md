# ts-service-template

Start a full-stack TypeScript app with one npm install. The sample app,
Ridgeline, lets you create an account, add private tasks, filter them
and change their status.

## Quick start

Use Node 22.22.2 or newer in the 22 series and Docker with Compose.

```sh
nvm use
npm ci
npm run setup
npm run dev
```

Open [localhost:5173](http://localhost:5173) and select **Create an account**.
The API listens on port 3000. PostgreSQL uses port 5432.
The separate worker starts with `npm run worker`. It cancels pending tasks
older than one day by default.

Setup creates a private `.env` with a random auth secret if the file is absent.
It starts PostgreSQL 18 and creates the schema from the baseline.
To use your own empty PostgreSQL 18 database, run `npm run env:init`, set `DATABASE_URL` and run
`npm run db:migrate`. Existing env files need a `BETTER_AUTH_SECRET` of at least
32 characters. Generate one with `openssl rand -hex 32`.

## Web and API

- `web/src/routes/` contains the server-rendered sign-in, task list and task detail routes.
  TanStack Start generates `routeTree.gen.ts`. Run the web build after a route change.
- `web/src/features/` contains the auth and task examples. The router creates a fresh
  tRPC client and Query cache per request. The workspace provides a Zustand filter store.
- `web/src/components/ui/` contains the local shadcn components. Change theme tokens
  in `web/src/styles.css` and replace the sample art in `web/public/ridge.svg`.
- `src/infra/http/router.ts` exports the tRPC router type. Only the type crosses into
  the browser. Both sides validate data with Zod schemas in `src/shared/`.
- The browser and API share an origin through Vite's development and preview proxy.
  `APP_ORIGIN` is the public browser origin. `API_ORIGIN` is the trusted API origin
  used by SSR and the proxy. Keep the two settings in sync with any port changes.
  A production host must also forward `/trpc` and `/api/auth` to the API.
- Better Auth stores each identity in `member`. The session's `user.id` is the
  member ID. Each member can read and change only their own tasks.
  [ADR-0008](docs/adr/0008-member-identity.md) explains the identity model.

### React effects

ESLint bans direct `useEffect` calls outside [one shared hook](web/src/lib/useMountEffect.ts).
Compute derived values during render. Handle clicks and form submissions in
event handlers. Load server data with route loaders and TanStack Query.
Use `useSyncExternalStore` to subscribe to an external store. For an example
of a router callback, see how `web/src/routes/__root.tsx` logs errors in `onCatch`.

Use `useMountEffect(setup)` when an external resource should live as long as
the component. For example, a feature hook can attach a third-party widget.

```ts
useMountEffect(() => {
  const widget = attachWidget();
  return () => widget.destroy();
});
```

The hook takes no dependency list. It keeps the initial callback across
rerenders. Use a new component `key` if a change requires a fresh instance.
React Strict Mode can run setup, cleanup and setup again in development.
Make sure cleanup releases everything setup creates.

### API routes

Use `GET /health` for health checks, `/api/auth/*` for Better Auth and
`/trpc` for application requests.

| tRPC procedure     | Input                                                                  |
| ------------------ | ---------------------------------------------------------------------- |
| `session`          | None. Returns a user or null.                                          |
| `tasks.list`       | `{ limit?: number, offset?: number }` up to 100 per page, oldest first |
| `tasks.get`        | `{ id }`                                                               |
| `tasks.create`     | `{ title }`                                                            |
| `tasks.transition` | `{ id, to }`                                                           |

For a trusted local MCP client, set `MCP_USER_ID` to a member ID
and use `npm run --silent mcp` as the stdio command. The only tool is
`list_tasks`. It calls the same task service as tRPC. Keep this process local.
It trusts its operator to select the account.

### Agent (optional)

Set `OPENROUTER_API_KEY` to turn on the agent: a [Mastra](https://mastra.ai)
agent on any [OpenRouter](https://openrouter.ai) model (`LLM_MODEL`, default
`anthropic/claude-opus-5.5`). Signed-in users call `POST /api/agent/run` with
`{ conversationId, message }` and get an AI SDK UI message stream (SSE) back,
which `useChat` from `@ai-sdk/react` reads as is. Each (user, conversation)
keeps its history in Postgres, in Mastra's own `mastra` schema. Without a key
the API still starts and the route answers 503.

The example tool, `list_tasks`, calls the same task service as tRPC. To make
the agent yours, rewrite the instructions in `src/infra/agent/agent.ts` and add
tools in `src/infra/agent/tools.ts`, which walks through the pattern. See
[ADR-0007](docs/adr/0007-agent-module.md) for the module's boundaries.

### Optional telemetry

Set `VITE_FARO_URL` to a Faro collector that forwards to your Loki and Grafana stack.
Set `VITE_POSTHOG_KEY` to a public project key to enable task events. Configure
replay in PostHog. The client masks all inputs and text marked `data-private` and
samples 10% of sessions. Set any usage caps with the provider. Both integrations
are off without settings. Rebuild after changing browser settings.

### Verify a fork

```sh
npm run check
npm run build
npx playwright install chromium
TEST_DATABASE_URL=postgres://app:app@localhost:5432/app_test npm run test:e2e
```

Use a separate empty test database. With the local Compose service, create it
once with `docker compose exec postgres createdb -U app app_test`.
Stop the dev servers first. Playwright applies migrations, starts the compiled
API and Vite preview, then checks private routes, keyboard navigation, a phone
viewport, contrast, accessible names and the 200 KiB gzip budget.
The tests create accounts and tasks. CI supplies a fresh database.

Read the [project rules](AGENTS.md), [architecture decision](docs/adr/0004-full-stack.md)
and [template review](docs/template-review.md) for the layer rules and launch decisions.
Hosting remains open. The Docker image serves the API and worker.
Use Vite preview for local verification only.

## What's baked in

### Layered architecture, lint-enforced (ADR-0002)

```
src/
  domain/    pure decision logic — relative imports only; no I/O, timers, process
  app/       use-cases over ports (interfaces) — tested against in-memory fakes
  infra/db/     the ONLY place SQL/ORM imports are legal; 100% per-file coverage
  infra/http/   Express surface; strict Zod at the edge, one error→status map
  infra/mcp/    local read-only tool adapter
  infra/agent/  the LLM agent (Mastra + OpenRouter) behind its AgentRuntime seam
  api/ worker/ mcp/  wiring shells: config + construction + signals, zero logic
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
  other covered backend files have a 90% per-file floor. Web logic and stores
  have a 90% floor. Hooks have an 80% floor. Components use browser tests.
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
The Docker runtime omits dev and optional dependencies. Use direct runtime
dependencies for everything the API, worker or MCP process imports.

### Workflow guardrails

- `npm run check` — typecheck ∥ oxlint+eslint ∥ knip ∥ prettier, then the full
  suite with coverage. `check:fast` scopes tests to the diff vs origin/main.
- Git hooks (auto-wired on install): pre-commit formats and lints staged files.
  Pre-push runs `check:fast`. The commit-msg hook
  enforces conventional commits. CI (`.github/workflows/ci.yml`) is the real
  gate — static + unit (`check`, split across four runners), e2e (build +
  Playwright), docker (the shipped image), and commitlint; require them all in
  branch protection.
- ADRs in `docs/adr/`; the PR template encodes "the PR body is the durable
  record".

## Forking checklist

1. Rename in `package.json` (`name`, `description`) and this README.
2. Replace the example slice: `domain/task.ts` → your model,
   `app/task-service.ts` → your use-cases, `infra/db/schema.ts` +
   `task-repo.ts` → your tables/queries, `infra/http/router.ts` → your procedures.
   Update the shared schemas, MCP tool, agent instructions and tools
   (`infra/agent/`), web features and Playwright flows.
   Delete what you don't need — knip will point at anything you orphaned.
3. Run `npm run db:generate` after each schema change. Keep applied migrations.
4. Extend `src/shared/config.ts` for backend settings and `web/src/env.ts` for web settings.
5. Adjust the mutation-test scope in `stryker.config.mjs` to your domain
   modules; adjust ADR-0002 if your layering genuinely differs.
6. Keep the ratchets: if a coverage floor blocks you, the answer is a test or
   an extracted shell with a justification — never a lowered number (ADR-0003).

## MCP servers

`.mcp.json` lists the MCP servers every Claude Code session in this repo gets; Claude Code asks
once before starting them. Add a shared server there, and a personal one with
`claude mcp add --scope local` (or `--scope user` for every project).

- **aws**: the AWS MCP Server, through AWS's signing proxy, signed as the AWS profile `cypress`
  (the project's AWS account). It has read and write access: besides AWS docs it runs AWS API
  calls (`run_script`), so a session can do whatever your IAM user is allowed to do.

  First-time setup, once per machine:
  1. `brew install uv awscli` (AWS CLI 2.32 or later).
  2. Get an IAM user in the project's AWS account; ask for the account ID.
  3. `aws login --profile cypress --region us-east-1`, then sign in as that IAM user.
     `aws sts get-caller-identity --profile cypress` should show the project's account.
  4. Start `claude` in this repo, approve `aws`, and check `/mcp` shows it connected.

  When the login expires, AWS calls fail on credentials: run step 3 again. A fork in another
  account or region changes the profile name, the endpoint and `AWS_REGION` in `.mcp.json`.

## AWS deployment

Merging to `main` runs CI. AWS releases are off by default. After the [first manual deployment](docs/aws-deployment.md), you can [enable automatic releases](docs/aws-deployment.md#automatic-releases-from-main) with a GitHub OIDC role and three repository variables. Provisioning, infrastructure changes and teardown stay manual.

## Scripts

| Script                                  | What                                                          |
| --------------------------------------- | ------------------------------------------------------------- |
| `check` / `check:fast` / `check:static` | the quality gates                                             |
| `api` / `worker`                        | run the services (tsx)                                        |
| `db:generate` / `db:migrate`            | drizzle-kit diff / apply committed migrations                 |
| `test` / `test:watch` / `test:changed`  | vitest with coverage / watch / diff-scoped                    |
| `test:mutation`                         | Stryker over the domain core                                  |
| `lint` / `lint:fix` / `format`          | oxlint+eslint / autofix / prettier                            |
| `build`                                 | compile the API into `dist/` and the web app into `web/dist/` |
| `dev` / `web`                           | start the API and Vite together / start Vite only             |
| `test:e2e`                              | run Chromium against the production build                     |
