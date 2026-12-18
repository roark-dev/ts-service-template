/**
 * Guardrail tests for the ESLint config itself.
 *
 * Flat-config semantics are a trap: when two config blocks match the same file
 * and both configure the same rule, the LATER block's options REPLACE the
 * earlier one's — they do not merge. A refactor can silently drop a ban with
 * every other check still green. These tests lint adversarial probe files
 * through the REAL config and assert every ban actually fires, so the config
 * cannot quietly lose a guardrail.
 *
 * Probes are written to disk (typed linting requires files inside the tsconfig
 * project) and removed afterwards. If a crashed run leaves them behind, lint
 * and typecheck fail loudly on the probe paths — they cannot linger silently.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC_PROBES = path.join(ROOT, 'src', '__lint-probes__');
const DOMAIN_PROBES = path.join(ROOT, 'src', 'domain', '__lint-probes__');
const APP_PROBES = path.join(ROOT, 'src', 'app', '__lint-probes__');
const SHARED_PROBES = path.join(ROOT, 'src', 'shared', '__lint-probes__');
const SHARED_DB_PROBES = path.join(ROOT, 'src', 'shared', 'db', '__lint-probes__');
const INFRA_PROBES = path.join(ROOT, 'src', 'infra', '__lint-probes__');
const DB_PROBES = path.join(ROOT, 'src', 'infra', 'db', '__lint-probes__');
const AGENT_PROBES = path.join(ROOT, 'src', 'infra', 'agent', '__lint-probes__');
const PROBE_DIRS = [
  SRC_PROBES,
  DOMAIN_PROBES,
  APP_PROBES,
  SHARED_PROBES,
  SHARED_DB_PROBES,
  INFRA_PROBES,
  DB_PROBES,
  AGENT_PROBES,
];

const probeFiles: Record<string, string> = {
  // The agent module cannot see the API that hosts it (the entrypoints,
  // infra/http, express, Better Auth, tRPC, node:http) nor db/ (app data comes
  // through app/ use cases; its own store is injected), so it can move to its
  // own server; the SQL baseline (pg, @mastra/pg) still holds there. One
  // violation per line 1-12.
  [path.join(AGENT_PROBES, 'escape.ts')]: [
    "import '../../../api/index.js';",
    "import '../../../worker/index.js';",
    "import '../../../mcp/index.js';",
    "import { buildApp } from '../../http/app.js';",
    "import express from 'express';",
    "import { betterAuth } from 'better-auth';",
    "import { initTRPC } from '@trpc/server';",
    "import { createServer } from 'node:http';",
    "import { createAgentStore } from '../../db/agent-store.js';",
    "import { tasks } from '../../db/schema.js';",
    "import pg from 'pg';",
    "import { PostgresStore } from '@mastra/pg';",
    'export const used = {',
    '  buildApp, express, betterAuth, initTRPC, createServer,',
    '  createAgentStore, tasks, pg, PostgresStore,',
    '};',
  ].join('\n'),
  // ...while Mastra, the AI SDK, shared/ and app/ stay importable there.
  [path.join(AGENT_PROBES, 'allowed.ts')]: [
    "import { toAISdkStream } from '@mastra/ai-sdk';",
    "import { Agent } from '@mastra/core/agent';",
    "import { Memory } from '@mastra/memory';",
    "import type { UIMessageChunk } from 'ai';",
    "import { createLogger } from '../../../shared/logger.js';",
    "import { createTaskService } from '../../../app/task-service.js';",
    'export type Chunk = UIMessageChunk;',
    'export const used = { toAISdkStream, Agent, Memory, createLogger, createTaskService };',
  ].join('\n'),
  // The seam: outside the agent module only src/infra/agent/index.ts may be
  // imported. Line 1 (an internal) fires in every layer's block; line 2 (the
  // entry file) never fires for this rule.
  [path.join(SRC_PROBES, 'agent-seam.ts')]: [
    "import { createAgent } from '../infra/agent/agent.js';",
    "import { createAgentRuntime } from '../infra/agent/index.js';",
    'export const used = { createAgent, createAgentRuntime };',
  ].join('\n'),
  [path.join(INFRA_PROBES, 'agent-seam.ts')]: [
    "import { AgentRequest } from '../agent/runtime.js';",
    "import { createAgentRuntime } from '../agent/index.js';",
    'export const used = { AgentRequest, createAgentRuntime };',
  ].join('\n'),
  [path.join(DB_PROBES, 'agent-seam.ts')]: [
    "import { createMastraLogger } from '../../agent/mastra-logger.js';",
    "import { createAgentRuntime } from '../../agent/index.js';",
    'export const used = { createMastraLogger, createAgentRuntime };',
  ].join('\n'),
  [path.join(APP_PROBES, 'agent-seam.ts')]: [
    "import { createAgent } from '../../infra/agent/agent.js';",
    "import { createAgentRuntime } from '../../infra/agent/index.js';",
    'export const used = { createAgent, createAgentRuntime };',
  ].join('\n'),
  [path.join(SHARED_PROBES, 'agent-seam.ts')]: [
    "import { createAgent } from '../../infra/agent/agent.js';",
    "import { createAgentRuntime } from '../../infra/agent/index.js';",
    'export const used = { createAgent, createAgentRuntime };',
  ].join('\n'),
  [path.join(SHARED_DB_PROBES, 'agent-seam.ts')]: [
    "import { createAgent } from '../../../infra/agent/agent.js';",
    "import { createAgentRuntime } from '../../../infra/agent/index.js';",
    'export const used = { createAgent, createAgentRuntime };',
  ].join('\n'),
  // Mastra confinement: @mastra/* anywhere outside the agent module fires, in
  // every layer's block (each is the last no-restricted-imports match for its
  // files, so each must carry the ban).
  [path.join(SRC_PROBES, 'mastra.ts')]: [
    "import { Agent } from '@mastra/core/agent';",
    "import { Memory } from '@mastra/memory';",
    'export const used = { Agent, Memory };',
  ].join('\n'),
  [path.join(INFRA_PROBES, 'mastra.ts')]: [
    "import { Agent } from '@mastra/core/agent';",
    "import { toAISdkStream } from '@mastra/ai-sdk';",
    'export const used = { Agent, toAISdkStream };',
  ].join('\n'),
  [path.join(APP_PROBES, 'mastra.ts')]: [
    "import { Agent } from '@mastra/core/agent';",
    'export const used = { Agent };',
  ].join('\n'),
  [path.join(SHARED_PROBES, 'mastra.ts')]: [
    "import { Agent } from '@mastra/core/agent';",
    'export const used = { Agent };',
  ].join('\n'),
  [path.join(SHARED_DB_PROBES, 'mastra.ts')]: [
    "import { Agent } from '@mastra/core/agent';",
    'export const used = { Agent };',
  ].join('\n'),
  // db/ may import Mastra's Postgres store (it is a SQL client) but nothing
  // else from Mastra: only line 2 fires.
  [path.join(DB_PROBES, 'mastra.ts')]: [
    "import { PostgresStore } from '@mastra/pg';",
    "import { Agent } from '@mastra/core/agent';",
    'export const used = { PostgresStore, Agent };',
  ].join('\n'),
  // ...and @mastra/pg outside db/ is SQL outside db/.
  [path.join(INFRA_PROBES, 'mastra-pg.ts')]: [
    "import { PostgresStore } from '@mastra/pg';",
    'export const used = { PostgresStore };',
  ].join('\n'),
  // Every table has a createdAt column, however the columns are spelled:
  // inline, spread from a helper, or returned by the callback form.
  [path.join(DB_PROBES, 'created-at.ts')]: [
    "import { pgTable as table, text, timestamp } from 'drizzle-orm/pg-core';",
    "const stamps = () => ({ createdAt: timestamp('created_at').notNull() });",
    "export const spread = table('spread', { id: text('id').primaryKey(), ...stamps() });",
    "export const missing = table('missing', { id: text('id').primaryKey() });",
    "export const callback = table('callback', (t) => ({ id: t.text('id').primaryKey() }));",
    "export const callbackOk = table('callback_ok', (t) => ({ createdAt: t.timestamp('created_at') }));",
  ].join('\n'),
  [path.join(SRC_PROBES, 'env.ts')]: 'export const env = process.env.DATABASE_URL;',
  [path.join(SRC_PROBES, 'randomness.ts')]: 'export const rand = Math.random();',
  // Wall-clock reads only via src/shared/clock.ts.
  [path.join(SRC_PROBES, 'wallclock.ts')]: [
    'export const now = Date.now();',
    'export const d = new Date();',
  ].join('\n'),
  // Phantom-dependency ban: production code may only import declared runtime
  // dependencies. 'eslint' is a devDependency — allowed in tests and config,
  // banned in src/** production files (a transitively-present package would
  // resolve locally, then break in the production container).
  [path.join(SRC_PROBES, 'phantom-dep.ts')]: [
    "import { ESLint } from 'eslint';",
    'export const used = { ESLint };',
  ].join('\n'),
  // Deterministic import order: builtins before external packages.
  [path.join(SRC_PROBES, 'import-order.ts')]: [
    "import { z } from 'zod';",
    "import path from 'node:path';",
    'export const used = { z, path };',
  ].join('\n'),
  // Suppression hygiene: a disable directive that suppresses nothing is an
  // error — stale suppressions can't accumulate and mask future violations.
  [path.join(SRC_PROBES, 'unused-disable.ts')]: [
    '// eslint-disable-next-line no-console',
    'export const noViolationHere = 1;',
  ].join('\n'),
  // No unsafe `as` assertions.
  [path.join(SRC_PROBES, 'unsafe-assert.ts')]: [
    'const value: unknown = {};',
    'export const narrowed = value as { a: number };',
  ].join('\n'),
  // Import cycles are detected. Named value imports on purpose: no-cycle
  // skips bare side-effect imports (upstream import-x quirk).
  [path.join(SRC_PROBES, 'cycle-a.ts')]: [
    "import { b } from './cycle-b.js';",
    'export const a: number = b;',
  ].join('\n'),
  [path.join(SRC_PROBES, 'cycle-b.ts')]: [
    "import { a } from './cycle-a.js';",
    'export const b = 2;',
    'export const useA = (): number => a;',
  ].join('\n'),
  // domain/ purity — no package/node imports, no internal escapes, no ambient
  // side-effect globals.
  [path.join(DOMAIN_PROBES, 'impure.ts')]: [
    "import { readFileSync } from 'node:fs';",
    "import express from 'express';",
    "import { loadConfig } from '../../shared/config.js';",
    "export const p = fetch('https://example.com');",
    'export const t = setTimeout(() => undefined, 1);',
    'export const used = { readFileSync, express, loadConfig };',
  ].join('\n'),
  // Relative imports within domain/ stay allowed.
  [path.join(DOMAIN_PROBES, 'pure.ts')]: [
    "import type { Task } from '../task.js';",
    'export type Probe = Task;',
  ].join('\n'),
  // Domain TESTS may import test tooling (vitest) but still must not escape
  // into other layers — nor reach for SQL clients. Written mid-run, so
  // vitest's own collection (done at startup) never picks it up as a test file.
  [path.join(DOMAIN_PROBES, 'escape.test.ts')]: [
    "import pg from 'pg';",
    "import { describe } from 'vitest';",
    "import { loadConfig } from '../../shared/config.js';",
    'export const used = { describe, loadConfig, pg };',
  ].join('\n'),
  // Layer boundaries (ADR-0002): dependencies point left only. app/ depends on
  // ports it declares; infra/ implements them — app/ must never import infra/
  // or the entrypoint shells.
  [path.join(APP_PROBES, 'escape.ts')]: [
    "import '../../api/index.js';",
    "import { connectLiveDb } from '../../infra/db/live-db.js';",
    "import { buildApp } from '../../infra/http/app.js';",
    'export const used = { connectLiveDb, buildApp };',
  ].join('\n'),
  // ...while the allowed directions (app/ → domain/, app/ → shared/) stay clean.
  [path.join(APP_PROBES, 'allowed.ts')]: [
    "import { TASK_STATUSES } from '../../domain/task.js';",
    "import { systemClock } from '../../shared/clock.js';",
    'export const used = { TASK_STATUSES, systemClock };',
  ].join('\n'),
  // app/ TESTS may import test tooling but still not infra/ — app use-cases are
  // tested against in-memory fakes, not adapters (AGENTS.md discipline).
  // Written mid-run, so vitest's startup collection never picks it up.
  [path.join(APP_PROBES, 'escape.test.ts')]: [
    "import { describe } from 'vitest';",
    "import { createMigratedTestDb } from '../../infra/db/pglite.testing.js';",
    'export const used = { describe, createMigratedTestDb };',
  ].join('\n'),
  // shared/ is a leaf layer of confined seams — it must not import app/ or
  // infra/ (a shared helper that reaches right drags the whole graph with it).
  [path.join(SHARED_PROBES, 'escape.ts')]: [
    "import { createTaskService } from '../../app/task-service.js';",
    "import { buildApp } from '../../infra/http/app.js';",
    'export const used = { createTaskService, buildApp };',
  ].join('\n'),
  // shared/db/ keeps the SQL exemption (it is the pool factory's home) but the
  // layer boundary still holds: exactly the app/ import fires, not the pg one.
  [path.join(SHARED_DB_PROBES, 'escape.ts')]: [
    "import pg from 'pg';",
    "import { createTaskService } from '../../../app/task-service.js';",
    'export const used = { pg, createTaskService };',
  ].join('\n'),
  // infra/ may import app/ (it implements the ports) but never the entrypoint
  // shells — api/ and worker/ are the rightmost layer.
  [path.join(INFRA_PROBES, 'escape.ts')]: [
    "import '../../api/index.js';",
    "import '../../worker/index.js';",
    "import { createTaskService } from '../../app/task-service.js';",
    'export const used = { createTaskService };',
  ].join('\n'),
  // Test-support isolation holds INSIDE the db zone too: db/ production code
  // must not import a .testing module (dev-only deps would enter the prod graph).
  [path.join(DB_PROBES, 'testing-inside-db.ts')]: [
    "import { createMigratedTestDb } from '../pglite.testing.js';",
    'export const used = { createMigratedTestDb };',
  ].join('\n'),
  // SQL confinement: raw SQL clients and the ORM are banned outside db/
  // modules, so every query lives under the coverage-thresholded glob
  // (vitest.config.ts).
  [path.join(SRC_PROBES, 'sql-outside-db.ts')]: [
    "import { PGlite } from '@electric-sql/pglite';",
    "import { getTableColumns } from 'drizzle-orm';",
    "import { drizzle } from 'drizzle-orm/pglite';",
    "import pg from 'pg';",
    'export const used = { PGlite, getTableColumns, drizzle, pg };',
  ].join('\n'),
  // ...and stay allowed inside db/ modules (the exemption works).
  [path.join(DB_PROBES, 'sql-inside-db.ts')]: [
    "import { getTableColumns } from 'drizzle-orm';",
    "import pg from 'pg';",
    'export const used = { getTableColumns, pg };',
  ].join('\n'),
  // Test-support isolation: production code must not import *.testing.ts
  // modules (they carry dev-only test deps like pglite).
  [path.join(SRC_PROBES, 'testing-import.ts')]: [
    "import { createMigratedTestDb } from '../infra/db/pglite.testing.js';",
    'export const used = { createMigratedTestDb };',
  ].join('\n'),
  // parseInt(x)||default / Number.parseInt(x)||default / Number(x)||default
  // silently replace an explicit 0 with the default. The Number.isFinite
  // ternary on the last line is the safe replacement and must NOT fire.
  [path.join(SRC_PROBES, 'numeric-falsy.ts')]: [
    "export const viaNumberParseInt = Number.parseInt('5', 10) || 10;",
    "export const viaGlobalParseInt = parseInt('5', 10) || 10;",
    "export const viaNumber = Number('5') || 10;",
    "const raw = Number.parseInt('5', 10);",
    'export const safeTernary = Number.isFinite(raw) ? raw : 10;',
  ].join('\n'),
  // Bare `new pg.Pool(...)` / `new Pool(...)` are confined to the shared
  // factory; calling the factory itself (createPgPool) must NOT fire.
  [path.join(DB_PROBES, 'pool-ban.ts')]: [
    "import pg, { Pool } from 'pg';",
    "import { createPgPool } from '../../../shared/db/pg-pool-factory.js';",
    "export const badDefaultImport = new pg.Pool({ connectionString: 'x' });",
    "export const badNamedImport = new Pool({ connectionString: 'x' });",
    "export const good = createPgPool({ connectionString: 'x' });",
  ].join('\n'),
  // fetch(url) with no options argument at all can never carry a signal;
  // fetch(url, { signal }) — a real 2-argument call — must NOT fire.
  [path.join(SRC_PROBES, 'fetch-signal.ts')]: [
    "export const bad = fetch('https://example.com');",
    "export const good = fetch('https://example.com', { signal: new AbortController().signal });",
  ].join('\n'),
  // Raw SQL in a TEST file: seeding belongs in the db/ row factories, so every
  // spelling that actually carries a statement must fire — the `sql` tag (line
  // 5), sql.raw (6), a string or untagged template passed to .execute (7-8),
  // .query (9) or PGlite's .exec (10), and the member-form `client.sql` tag
  // (11). Banning only the tagged template would just reroute the same INSERT
  // through `db.execute('insert into …')`, which drizzle types and accepts.
  //
  // Lines 12-13 are the false-positive guard and matter as much as the hits:
  // `.query({ … })` and `.query('page=1')` are BOTH real superagent calls (its
  // signature takes an object or a query STRING), and this template's own HTTP
  // tests use that API. A ban keyed on the method name instead of on the
  // argument would break them — which is why the selectors match a leading SQL
  // statement keyword, not a receiver.
  //
  // Lines 14-17 are the flat-config regression guard for the test-scoped block
  // — it is the LAST no-restricted-syntax match for *.test.ts, so a future
  // edit that trims a re-spread would un-ban the wall clock / numeric-falsy /
  // pg.Pool in every test file with every other probe still green. Line 18 (a
  // real 2-argument fetch) must stay clean too: tests may stub fetch, and that
  // ban is NOT re-spread here. Written mid-run, so vitest's startup collection
  // never picks this up as a test file.
  [path.join(DB_PROBES, 'raw-sql.test.ts')]: [
    "import { sql } from 'drizzle-orm';",
    "import pg from 'pg';",
    'declare const db: { execute: (q: unknown) => void; query: (q: unknown) => void; exec: (q: string) => void };',
    'declare const client: { sql: (s: TemplateStringsArray) => void };',
    "export const tagged = sql`insert into tasks (title) values ('x')`;",
    'export const raw = sql.raw("insert into tasks (title) values (\'x\')");',
    'db.execute("insert into tasks (title) values (\'x\')");',
    "db.execute(`insert into tasks (title) values ('x')`);",
    'db.query("insert into tasks (title) values (\'x\')");',
    'db.exec("delete from tasks");',
    "export const viaClientTag = client.sql`insert into tasks (title) values ('x')`;",
    "db.query({ page: '1' });",
    "db.query('page=1');",
    'export const now = Date.now();',
    'export const d = new Date();',
    "export const viaParseInt = Number.parseInt('5', 10) || 10;",
    "export const pool = new pg.Pool({ connectionString: 'x' });",
    "export const stubbed = fetch('https://example.com');",
  ].join('\n'),
  // ...and a test-support module is in scope too — a seed helper one file away
  // from the test is exactly how a test-file-only ban gets walked past.
  [path.join(DB_PROBES, 'raw-sql.testing.ts')]: [
    "import { sql } from 'drizzle-orm';",
    "export const seed = sql`insert into tasks (title) values ('x')`;",
  ].join('\n'),
  // Flat-config regression guard: the fetch-signal block is the LAST (most
  // specific) block in the no-restricted-syntax chain for production files, so
  // it is the one place a future edit that trims a spread — e.g. forgetting
  // `...restrictedSyntaxWallClockBase` — would silently un-ban Date.now/
  // numeric-falsy/pg.Pool in production code with every OTHER probe still
  // green. This probe re-asserts all composed-in bans actually fire in a
  // production-scoped file.
  [path.join(SRC_PROBES, 'baseline-still-banned.ts')]: [
    "import pg from 'pg';",
    'export const now = Date.now();',
    'export const d = new Date();',
    "export const viaParseInt = Number.parseInt('5', 10) || 10;",
    "export const pool = new pg.Pool({ connectionString: 'x' });",
    "const raw = Number.parseInt('5', 10);",
    'export const safe = Number.isFinite(raw) ? raw : 10;',
  ].join('\n'),
};

let resultsByFile: Map<string, ESLint.LintResult>;

function messagesFor(filePath: string, ruleId: string): number {
  const result = resultsByFile.get(filePath);
  if (!result) throw new Error(`no lint result for ${filePath}`);
  return result.messages.filter((m) => m.ruleId === ruleId).length;
}

/** The 1-based source lines a given rule fired on, ascending. */
function linesFor(filePath: string, ruleId: string): number[] {
  const result = resultsByFile.get(filePath);
  if (!result) throw new Error(`no lint result for ${filePath}`);
  return result.messages
    .filter((m) => m.ruleId === ruleId)
    .map((m) => m.line)
    .toSorted((a, b) => a - b);
}

/** The lines a given rule fired on with a message containing `text`, ascending. */
function linesWithMessage(filePath: string, ruleId: string, text: string): number[] {
  const result = resultsByFile.get(filePath);
  if (!result) throw new Error(`no lint result for ${filePath}`);
  return result.messages
    .filter((m) => m.ruleId === ruleId && m.message.includes(text))
    .map((m) => m.line)
    .toSorted((a, b) => a - b);
}

/** The real agent files the module's exemptions exist for. */
const AGENT_FILES = [
  'infra/agent/agent.ts',
  'infra/agent/index.ts',
  'infra/agent/mastra-logger.ts',
  'infra/agent/runtime.ts',
  'infra/agent/tools.ts',
  'infra/db/agent-store.ts',
  'infra/http/agent-run.ts',
  'api/index.ts',
];

beforeAll(async () => {
  for (const dir of PROBE_DIRS) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  }
  for (const [file, content] of Object.entries(probeFiles)) {
    writeFileSync(file, `${content}\n`);
  }

  const eslint = new ESLint({ cwd: ROOT });
  const targets = [
    ...Object.keys(probeFiles),
    // The real files the exemptions exist for must stay clean under the rules.
    path.join(ROOT, 'src', 'shared', 'config.ts'),
    path.join(ROOT, 'src', 'shared', 'clock.ts'),
    path.join(ROOT, 'src', 'shared', 'db', 'pg-pool-factory.ts'),
    // The two raw-SQL-in-tests exemptions: constraint-rejection cases, and the
    // harness's own session setup. Both must stay clean under the ban.
    path.join(ROOT, 'src', 'infra', 'db', 'schema.test.ts'),
    path.join(ROOT, 'src', 'infra', 'db', 'pglite.testing.ts'),
    // Every real table must satisfy the created_at rule.
    path.join(ROOT, 'src', 'infra', 'db', 'schema.ts'),
    // A test describing a table we do not own is not a table definition.
    path.join(ROOT, 'src', 'infra', 'db', 'agent-store.test.ts'),
    ...AGENT_FILES.map((file) => path.join(ROOT, 'src', file)),
  ];
  const results = await eslint.lintFiles(targets);
  resultsByFile = new Map(results.map((r) => [r.filePath, r]));
}, 240_000); // full-config typed lint pass; generous ceiling for slow CI boxes.

afterAll(() => {
  for (const dir of PROBE_DIRS) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('randomness ban (src/**)', () => {
  it('bans Math.random', () => {
    expect(
      messagesFor(path.join(SRC_PROBES, 'randomness.ts'), 'no-restricted-properties'),
    ).toBeGreaterThanOrEqual(1);
  });
});

describe('config hygiene', () => {
  it('bans process.env outside src/shared/config.ts', () => {
    expect(messagesFor(path.join(SRC_PROBES, 'env.ts'), 'no-restricted-properties')).toBe(1);
  });
  it('leaves the real config.ts clean (exemption works)', () => {
    const result = resultsByFile.get(path.join(ROOT, 'src', 'shared', 'config.ts'));
    expect(result?.messages).toEqual([]);
  });
});

describe('determinism: wall clock only via clock.ts', () => {
  it('bans Date.now() and new Date() elsewhere in src/**', () => {
    expect(messagesFor(path.join(SRC_PROBES, 'wallclock.ts'), 'no-restricted-syntax')).toBe(2);
  });
  it('leaves the real clock.ts clean (exemption works)', () => {
    const result = resultsByFile.get(path.join(ROOT, 'src', 'shared', 'clock.ts'));
    expect(result?.messages).toEqual([]);
  });
});

describe('no silent escape hatches', () => {
  it('bans unsafe type assertions', () => {
    expect(
      messagesFor(
        path.join(SRC_PROBES, 'unsafe-assert.ts'),
        '@typescript-eslint/no-unsafe-type-assertion',
      ),
    ).toBeGreaterThanOrEqual(1);
  });
  it('detects import cycles', () => {
    expect(
      messagesFor(path.join(SRC_PROBES, 'cycle-a.ts'), 'import-x/no-cycle'),
    ).toBeGreaterThanOrEqual(1);
  });
  it('bans devDependency imports from production src files', () => {
    expect(
      messagesFor(path.join(SRC_PROBES, 'phantom-dep.ts'), 'import-x/no-extraneous-dependencies'),
    ).toBeGreaterThanOrEqual(1);
  });
  it('enforces deterministic import order', () => {
    expect(
      messagesFor(path.join(SRC_PROBES, 'import-order.ts'), 'import-x/order'),
    ).toBeGreaterThanOrEqual(1);
  });
  it('reports unused disable directives as errors', () => {
    const result = resultsByFile.get(path.join(SRC_PROBES, 'unused-disable.ts'));
    const unused = (result?.messages ?? []).filter((m) =>
      m.message.includes('Unused eslint-disable directive'),
    );
    expect(unused.length).toBeGreaterThanOrEqual(1);
    expect(unused[0]?.severity).toBe(2); // 2 = error, not warning
  });
});

describe('domain/ purity boundary', () => {
  const impure = path.join(DOMAIN_PROBES, 'impure.ts');
  it('bans node builtins, packages, and internal escapes (fs, express, shared/)', () => {
    expect(messagesFor(impure, 'no-restricted-imports')).toBeGreaterThanOrEqual(3);
  });
  it('bans ambient side-effect globals (fetch, setTimeout)', () => {
    expect(messagesFor(impure, 'no-restricted-globals')).toBeGreaterThanOrEqual(2);
  });
  it('allows relative imports within domain/', () => {
    expect(messagesFor(path.join(DOMAIN_PROBES, 'pure.ts'), 'no-restricted-imports')).toBe(0);
  });
  it('domain tests may import vitest but still cannot escape to shared/ or SQL', () => {
    // Exactly two violations: the shared/ escape and the pg import. The
    // vitest import is allowed.
    expect(messagesFor(path.join(DOMAIN_PROBES, 'escape.test.ts'), 'no-restricted-imports')).toBe(
      2,
    );
  });
});

describe('layer boundaries: dependencies point left only (ADR-0002)', () => {
  it('app/ production code cannot import infra/ or the entrypoints', () => {
    // One violation per escape: api/, infra/db/, infra/http/.
    expect(messagesFor(path.join(APP_PROBES, 'escape.ts'), 'no-restricted-imports')).toBe(3);
  });
  it('app/ may import domain/ and shared/ (allowed directions stay clean)', () => {
    expect(messagesFor(path.join(APP_PROBES, 'allowed.ts'), 'no-restricted-imports')).toBe(0);
  });
  it('app/ tests may import vitest but not infra/ (in-memory-fakes doctrine)', () => {
    expect(messagesFor(path.join(APP_PROBES, 'escape.test.ts'), 'no-restricted-imports')).toBe(1);
  });
  it('shared/ cannot import app/ or infra/', () => {
    expect(messagesFor(path.join(SHARED_PROBES, 'escape.ts'), 'no-restricted-imports')).toBe(2);
  });
  it('shared/db/ keeps the SQL exemption but not the layer exemption', () => {
    // Exactly the app/ import fires; the pg import stays legal here.
    expect(messagesFor(path.join(SHARED_DB_PROBES, 'escape.ts'), 'no-restricted-imports')).toBe(1);
  });
  it('infra/ cannot import the entrypoint shells (api/, worker/)', () => {
    // Exactly the two entrypoint imports fire; the app/ import is a legal
    // left-pointing dependency (infra implements app-declared ports).
    expect(messagesFor(path.join(INFRA_PROBES, 'escape.ts'), 'no-restricted-imports')).toBe(2);
  });
});

describe('agent module: framework-free and the only home of Mastra (ADR-0007)', () => {
  it('cannot import the entrypoints, infra/http, express, Better Auth, tRPC, node:http, db/ or SQL clients', () => {
    expect(linesFor(path.join(AGENT_PROBES, 'escape.ts'), 'no-restricted-imports')).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
  });
  it('may import Mastra, the AI SDK, shared/ and app/', () => {
    expect(messagesFor(path.join(AGENT_PROBES, 'allowed.ts'), 'no-restricted-imports')).toBe(0);
  });
  it.each([
    ['a stray top-level src file', path.join(SRC_PROBES, 'mastra.ts'), [1, 2]],
    ['infra/', path.join(INFRA_PROBES, 'mastra.ts'), [1, 2]],
    ['app/', path.join(APP_PROBES, 'mastra.ts'), [1]],
    ['shared/', path.join(SHARED_PROBES, 'mastra.ts'), [1]],
    ['shared/db/', path.join(SHARED_DB_PROBES, 'mastra.ts'), [1]],
    ['db/ (except @mastra/pg)', path.join(DB_PROBES, 'mastra.ts'), [2]],
    ['infra/ for @mastra/pg (SQL outside db/)', path.join(INFRA_PROBES, 'mastra-pg.ts'), [1]],
  ])('bans Mastra imports in %s', (_where, file, lines) => {
    expect(linesFor(file, 'no-restricted-imports')).toEqual(lines);
  });
  it.each([
    ['a stray top-level src file', path.join(SRC_PROBES, 'agent-seam.ts')],
    ['infra/', path.join(INFRA_PROBES, 'agent-seam.ts')],
    ['db/', path.join(DB_PROBES, 'agent-seam.ts')],
    ['app/', path.join(APP_PROBES, 'agent-seam.ts')],
    ['shared/', path.join(SHARED_PROBES, 'agent-seam.ts')],
    ['shared/db/', path.join(SHARED_DB_PROBES, 'agent-seam.ts')],
  ])('lets %s import the agent only through its entry file', (_where, file) => {
    expect(linesWithMessage(file, 'no-restricted-imports', 'entry file')).toEqual([1]);
  });
  it.each(AGENT_FILES)('leaves the real %s clean (the exemptions work)', (file) => {
    expect(messagesFor(path.join(ROOT, 'src', file), 'no-restricted-imports')).toBe(0);
  });
});

describe('SQL confinement: queries only in db/ modules', () => {
  it('bans pg / drizzle-orm / pglite imports outside src/**/db/**', () => {
    expect(
      messagesFor(path.join(SRC_PROBES, 'sql-outside-db.ts'), 'no-restricted-imports'),
    ).toBeGreaterThanOrEqual(4);
  });
  it('allows them inside db/ modules (exemption works)', () => {
    expect(messagesFor(path.join(DB_PROBES, 'sql-inside-db.ts'), 'no-restricted-imports')).toBe(0);
  });
});

describe('test-support isolation: *.testing.ts is for tests only', () => {
  it('bans a production file importing a .testing module', () => {
    expect(
      messagesFor(path.join(SRC_PROBES, 'testing-import.ts'), 'no-restricted-imports'),
    ).toBeGreaterThanOrEqual(1);
  });
  it('bans it inside the db zone too (db/ production code included)', () => {
    expect(messagesFor(path.join(DB_PROBES, 'testing-inside-db.ts'), 'no-restricted-imports')).toBe(
      1,
    );
  });
});

describe('numeric-falsy env-parse footgun ban', () => {
  const file = path.join(SRC_PROBES, 'numeric-falsy.ts');
  it('bans Number.parseInt(x)||, parseInt(x)||, and Number(x)|| default patterns', () => {
    expect(linesFor(file, 'no-restricted-syntax')).toEqual([1, 2, 3]);
  });
  it('allows the safe Number.isFinite ternary replacement', () => {
    const result = resultsByFile.get(file);
    const onLine5 = (result?.messages ?? []).filter(
      (m) => m.ruleId === 'no-restricted-syntax' && m.line === 5,
    );
    expect(onLine5).toEqual([]);
  });
});

describe('pg.Pool confined to the shared factory', () => {
  const file = path.join(DB_PROBES, 'pool-ban.ts');
  it('bans both new pg.Pool(...) and new Pool(...) outside the factory', () => {
    expect(linesFor(file, 'no-restricted-syntax')).toEqual([3, 4]);
  });
  it('allows calling the factory itself (createPgPool)', () => {
    const result = resultsByFile.get(file);
    const onLine5 = (result?.messages ?? []).filter(
      (m) => m.ruleId === 'no-restricted-syntax' && m.line === 5,
    );
    expect(onLine5).toEqual([]);
  });
  it('the real factory module is clean under the rule (it is the one exemption)', () => {
    expect(
      messagesFor(
        path.join(ROOT, 'src', 'shared', 'db', 'pg-pool-factory.ts'),
        'no-restricted-syntax',
      ),
    ).toBe(0);
  });
});

describe('fetch(...) without an AbortSignal', () => {
  const file = path.join(SRC_PROBES, 'fetch-signal.ts');
  it('bans a bare fetch(url) call with no options argument at all', () => {
    expect(linesFor(file, 'no-restricted-syntax')).toEqual([1]);
  });
  it('allows a real 2-argument fetch(url, { signal }) call', () => {
    const result = resultsByFile.get(file);
    const onLine2 = (result?.messages ?? []).filter(
      (m) => m.ruleId === 'no-restricted-syntax' && m.line === 2,
    );
    expect(onLine2).toEqual([]);
  });
});

describe('raw SQL in tests: seed through the db/ row factories', () => {
  const file = path.join(DB_PROBES, 'raw-sql.test.ts');

  it('bans every spelling that carries a statement: sql tag, sql.raw, .execute/.query/.exec with a string or untagged template, and the member-form sql tag', () => {
    expect(linesFor(file, 'no-restricted-syntax')).toEqual(
      expect.arrayContaining([5, 6, 7, 8, 9, 10, 11]),
    );
  });

  it("leaves superagent’s .query({ … }) AND .query('page=1') alone — same method, no SQL", () => {
    const fired = linesFor(file, 'no-restricted-syntax');
    expect(fired).not.toContain(12);
    expect(fired).not.toContain(13);
  });

  it('bans it in a test-support (*.testing.ts) module too', () => {
    expect(linesFor(path.join(DB_PROBES, 'raw-sql.testing.ts'), 'no-restricted-syntax')).toEqual([
      2,
    ]);
  });

  it('re-spread baselines still fire in the test-scoped block, and fetch stays allowed', () => {
    // Lines 14-17: Date.now(), new Date(), Number.parseInt(...)||, new pg.Pool().
    // Line 18 (a stubbed fetch) must NOT fire — the fetch-signal ban is
    // deliberately not re-spread for tests. The exact line set is what makes
    // this catch both a deleted selector and a trimmed re-spread.
    expect(linesFor(file, 'no-restricted-syntax')).toEqual([5, 6, 7, 8, 9, 10, 11, 14, 15, 16, 17]);
  });

  it('leaves the constraint-rejection suite alone (the path exemption works)', () => {
    expect(
      messagesFor(path.join(ROOT, 'src', 'infra', 'db', 'schema.test.ts'), 'no-restricted-syntax'),
    ).toBe(0);
  });

  it('leaves the harness alone: `set time zone` is session setup with no builder form', () => {
    expect(
      messagesFor(
        path.join(ROOT, 'src', 'infra', 'db', 'pglite.testing.ts'),
        'no-restricted-syntax',
      ),
    ).toBe(0);
  });
});

describe('tables have created_at (src/infra/db/AGENTS.md)', () => {
  it('leaves tests alone: a test may describe a table we do not own', () => {
    const file = path.join(ROOT, 'src', 'infra', 'db', 'agent-store.test.ts');
    expect(messagesFor(file, 'db/created-at')).toBe(0);
  });
  it('fires on a table without createdAt, inline or in the callback form', () => {
    expect(linesFor(path.join(DB_PROBES, 'created-at.ts'), 'db/created-at')).toEqual([4, 5]);
  });

  it('every table in the real schema has one', () => {
    expect(messagesFor(path.join(ROOT, 'src', 'infra', 'db', 'schema.ts'), 'db/created-at')).toBe(
      0,
    );
  });
});

describe('flat-config regression guard: re-spread baselines still fire in the narrowest block', () => {
  it('wall-clock, numeric-falsy, and pg.Pool bans all still fire in a production-scoped file', () => {
    const file = path.join(SRC_PROBES, 'baseline-still-banned.ts');
    // Date.now() (line 2), new Date() (line 3), Number.parseInt(...)|| (line
    // 4), and new pg.Pool(...) (line 5) — exactly these four, proving every
    // re-spread baseline survived composition down to the last block.
    expect(linesFor(file, 'no-restricted-syntax')).toEqual([2, 3, 4, 5]);
  });
  it('a bare Number.parseInt(...) with no || and the Number.isFinite ternary are both left alone', () => {
    const file = path.join(SRC_PROBES, 'baseline-still-banned.ts');
    const onLines6and7 = (resultsByFile.get(file)?.messages ?? []).filter(
      (m) => m.ruleId === 'no-restricted-syntax' && (m.line === 6 || m.line === 7),
    );
    expect(onLines6and7).toEqual([]);
  });
});
