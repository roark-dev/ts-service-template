# 0004. One repository for the browser, server rendering and API

Date: 2026-12-14

Status: Accepted for the starter

## Context

A fork needs a usable account flow, a typed example feature and a short path to its first change.
The existing service already separates domain decisions, application logic and adapters.

## Decision

Keep the Node service in `src/`. Put TanStack Start in `web/`. Use a single
lockfile, separate strict TypeScript configs and one CI job for the full flow.
The web build uses dev dependencies. The API image only runs backend code.
Keep hosting open. Vite preview serves the built app for tests.

Use Start for server rendering and Router for typed routes. A fresh router,
tRPC client and Query cache serve each request. The server forwards cookies
only to the configured API origin. The browser uses the same origin for
`/trpc` and `/api/auth`. Keep authenticated HTML and tRPC responses out of shared caches.
A full navigation after sign-in and sign-out discards the previous account's cache.

Replace the public task REST routes with authenticated tRPC procedures.
Keep the health probe, Better Auth and MCP on their own protocols.
Use the same Zod task schemas and plain task service in the tRPC and MCP adapters.
Only the trusted local stdio process can select an account through configuration.
It exposes one read-only tool. The worker can cancel stale tasks across accounts.
A conditional status update prevents a stale write from undoing a worker cancellation.

Use Better Auth with the existing Drizzle database and migration history.
Bind a task repository to the session user ID. The browser cannot select an owner.
Older rows with no owner remain inaccessible through the API.
Deleting a user cascades to that user's tasks, sessions and accounts.

## Consequences

The generated route tree is in Git so a fresh checkout can typecheck before
running Vite. CI checks for drift. Playwright checks the HTML before hydration,
guest redirects, account access, transitions, keyboard controls and accessibility.
Chromium measures JavaScript from a cold navigation to each sample route.
The 200 KiB limit applies to the sum of compressed files, including shared chunks.

Use the frontend ESLint config for project rules and import-x for cycles.
Oxlint handles typed checks, React and JSX accessibility. The backend keeps
its original typed ESLint rules. Tests check the rules with failing examples.
Per-file coverage floors are 90% for logic and stores and 80% for hooks.
Keep simple local state in React. The task filter is the example of scoped
Zustand state. No multi-step flow currently needs a state machine.
