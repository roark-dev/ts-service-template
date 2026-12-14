# Contributing

## Setup

```sh
nvm use                # Node 22.22.2+ in the 22 series
npm ci                 # wires .githooks with prepare
npm run setup          # creates .env, starts Postgres and migrates
npm run dev            # starts the API and web app
```

Read [AGENTS.md](AGENTS.md) before editing the web app. See the [README](README.md#verify-a-fork) for the browser tests.

## The bar for merging

1. **CI green** — `npm run check` (typecheck, oxlint + eslint, knip, prettier,
   full tests with coverage ratchets) plus the production build, Playwright, the Docker image and
   commitlint. Branch protection should require every job in
   `.github/workflows/ci.yml`.
2. **Tests ride with behavior** — any behavior change carries its tests in the
   same PR. New SQL means new pglite tests (db/ is gated at 100% per file).
3. **No ratchet lowered, no rule suppressed** — see docs/adr/0003. If
   something is genuinely untestable wiring, pull the logic out and exclude
   the shell with a written justification in vitest.config.ts.
4. **The PR body is the durable record** — decisions, verified facts, measured
   numbers. Long-lived constraints get an ADR.

## Conventions

- Conventional commits (`feat:`, `fix:`, `chore:`, ...) — enforced by the
  commit-msg hook locally and commitlint in CI.
- The pre-push hook runs `check:fast`; bypass in emergencies with
  `git push --no-verify` (CI still gates).
- Import order, formatting: autofixed — `npm run lint:fix && npm run format`.
