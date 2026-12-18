/**
 * The agent module's entry file and its only public surface.
 *
 * The agent runs inside the API process, on purpose: one deployable, no
 * extra infrastructure. It stays extractable into its own server for when
 * that becomes necessary: when LLM latency or long streams tie up API
 * capacity, when the agent needs its own scaling or deploy cadence, or to
 * isolate its crashes and memory use from the API.
 *
 * The seam is AgentRuntime (`run(input) => stream`). The API depends only on
 * it and on this file. Extraction means putting this module behind its own
 * HTTP server and giving the API an HTTP client that implements the same
 * AgentRuntime; no caller changes. Data crossing the seam is plain: a
 * Zod-validated AgentRequest carrying a user id the API resolved from its
 * session, and a stream of AI SDK UI message chunks back.
 *
 * Data ownership: the agent's Mastra storage lives in its own `mastra`
 * schema, with no foreign keys or joins to app tables. The agent reaches app
 * data only through app/ use cases, never through the API's Express, tRPC or
 * auth objects. See docs/adr/0007-agent-module.md.
 *
 * Enforced by lint (eslint.config.mjs, probed in eslint-guardrails.test.ts):
 * this module cannot import the entrypoints, infra/http, infra/db, express,
 * better-auth, @trpc/* or node:http; nothing outside it imports @mastra/* or
 * any file here but this one.
 */
export { createAgentRuntime, createAgentRuntimeFromConfig } from './agent.js';
export { AgentRequest, MAX_MESSAGE_LENGTH } from './runtime.js';
export type { AgentRuntime, AgentRunOptions } from './runtime.js';
