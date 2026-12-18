# 0007. The agent module

Date: 2026-12-17
Status: Accepted

## Context

Most forks of this template end up wanting an LLM agent that can act on the
app's data for a signed-in user. Done ad hoc, the framework's calls spread
through the codebase, provider errors leak prompts into logs, and the agent
can never move out of the API process. The pattern here was first built and
run in a fork (bookbuilder) and is lifted back without its domain.

## Decision

The agent lives in `src/infra/agent/`, built on Mastra, with OpenRouter as the
model provider so a fork can switch models with one setting (`LLM_MODEL`).

- **Seam.** `index.ts` is the module's only public file. Callers use
  `AgentRuntime.run(request) => stream`: a Zod-validated `AgentRequest`
  (`userId`, `conversationId`, `message`) in, AI SDK UI message chunks out.
  Everything crossing it is plain data, so the agent can later run in its own
  server behind an HTTP client with the same interface.
- **Boundaries (lint, probe-tested).** Only `src/infra/agent/**` imports
  `@mastra/*`, except `@mastra/pg`, which is a SQL client and stays in db/.
  The module cannot import the entrypoints, `infra/http`, `infra/db`,
  Express, Better Auth, tRPC or `node:http`. Outside it, only `index.ts` is
  importable.
- **Tools** call app/ use cases (`tasksFor`, as tRPC does), validate input
  with the shared edge schemas, read the user from `requestContext` (set from
  the validated request, never from the model's input) and parse their output
  with the wire schema. An unexpected failure is logged and the model sees a
  fixed message. `list_tasks` is the worked example.
- **Memory.** One thread per (user, conversation): `${userId}:${conversationId}`.
  History is stored by Mastra's `PostgresStore` on the app's pool, in its own
  `mastra` schema, with no foreign keys to app tables. Mastra creates and
  migrates those tables itself, outside our Drizzle migrations.
- **Failure handling.** Mastra's retries are off: a mid-stream retry would
  resend text the client already has and spend the tokens again. The client
  sees a fixed error. Logs carry only an API error's name, message, status
  and URL, and the logger redacts the request and response bodies and headers
  an AI SDK error carries, for Mastra's own lines too.
- **Optional.** An unset or blank `OPENROUTER_API_KEY` means no agent: the
  API starts and `POST /api/agent/run` answers 503 `agent_unavailable`. A key
  that is set but invalid fails startup like any other setting.
- **Tests** never call the network: `mock-model.testing.ts` scripts model
  turns (text, tool calls, failures) with the AI SDK's mock model and records
  what Mastra sent.

## Consequences

- Five runtime dependencies (`@mastra/core`, `@mastra/memory`, `@mastra/pg`,
  `@mastra/ai-sdk`, `ai`), pinned exactly: Mastra moves fast.
- The agent shares the API's process, pool and deploy. Extraction is a new
  server around this module plus an HTTP `AgentRuntime` client in the API.
- The `mastra` schema is outside our migrations: Mastra upgrades may change
  its tables on first use.
- A fork that does not want an agent deletes `src/infra/agent/`,
  `src/infra/http/agent-run.ts` and `agent-errors.ts`,
  `src/infra/db/agent-store.ts`, their wiring and the dependencies; knip points at anything left over.
