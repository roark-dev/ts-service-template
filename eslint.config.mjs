// @ts-check
import eslint from '@eslint/js';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import importX from 'eslint-plugin-import-x';
import tseslint from 'typescript-eslint';
import { dbPlugin } from './eslint/db.mjs';

// FLAT-CONFIG TRAP: when two config blocks match the same file and both
// configure the same rule, the later block's options REPLACE the earlier
// one's — they do NOT merge. Any block that re-declares a no-restricted-*
// rule must therefore repeat the full baseline list below.
// src/eslint-guardrails.test.ts probes every ban through the real config so a
// refactor cannot silently lose one.

/** Baseline for `no-restricted-properties` — repeat in every block that sets it. */
const restrictedPropertiesBase = [
  {
    object: 'Math',
    property: 'random',
    message: 'Use node:crypto for randomness, not Math.random (not seedable, not crypto-safe).',
  },
];

// Baseline for the SQL-confinement `no-restricted-imports` patterns — repeat
// in every block that sets that rule (see the flat-config trap above). SQL
// clients and the ORM are importable only inside db/ modules (src/**/db/**),
// the layer under the 100% per-file coverage threshold in vitest.config.ts —
// so a SQL query can never exist outside the coverage-gated layer. Mastra's
// Postgres store (@mastra/pg) counts as a SQL client.
// (Line comments on purpose: the glob contains `*/`, which ends a block comment.)
const restrictedSqlImportPatternsBase = [
  {
    group: [
      'pg',
      'pg/*',
      'pg-*',
      'drizzle-orm',
      'drizzle-orm/*',
      '@electric-sql/pglite*',
      '@mastra/pg',
    ],
    message: 'SQL lives only in db/ modules (src/**/db/**), the coverage-thresholded query layer.',
  },
];

/** Baseline for `no-restricted-syntax` — determinism: wall-clock reads only via
 *  src/shared/clock.ts. Repeat in every block that sets that rule (see the
 *  flat-config trap above). */
const restrictedSyntaxWallClockBase = [
  {
    selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
    message: 'Read time via src/shared/clock.ts; pass timestamps in as values.',
  },
  {
    selector: "NewExpression[callee.name='Date']",
    message: 'Read time via src/shared/clock.ts; pass timestamps in as values.',
  },
];

// Baseline for the numeric-falsy env-parse footgun ban:
// `Number.parseInt(x, 10) || default` / `parseInt(x, 10) || default` /
// `Number(x) || default` silently replace an explicit, legitimate `0` with the
// default — `||` triggers on ANY falsy left-hand result, not just
// undefined/null. `prefer-nullish-coalescing` does NOT catch this (the parse
// returns `number`, not a nullable type), so this is its own rule. Repeat in
// every block that sets `no-restricted-syntax` (flat-config trap above). The
// safe replacement is a Zod field (`z.coerce.number().int().min().max()
// .default()`, see src/shared/config.ts — `.default()` only substitutes on an
// UNDEFINED input, never on a falsy parsed value) or a `Number.isFinite`
// ternary/`??` for one-off parsing outside a schema.
const restrictedSyntaxNumericFalsyBase = [
  {
    selector:
      "LogicalExpression[operator='||'][left.callee.object.name='Number'][left.callee.property.name='parseInt']",
    message:
      'Numeric-falsy parse footgun: Number.parseInt(x) || default silently replaces an explicit 0 with the default. Parse via a Zod field (z.coerce.number()…default(), see src/shared/config.ts) or a Number.isFinite check + `??`, never `||`.',
  },
  {
    selector: "LogicalExpression[operator='||'][left.callee.name='parseInt']",
    message:
      'Numeric-falsy parse footgun: parseInt(x) || default silently replaces an explicit 0 with the default. Parse via a Zod field (z.coerce.number()…default(), see src/shared/config.ts) or a Number.isFinite check + `??`, never `||`.',
  },
  {
    selector: "LogicalExpression[operator='||'][left.callee.name='Number']",
    message:
      'Numeric-falsy parse footgun: Number(x) || default silently replaces an explicit 0 with the default. Parse via a Zod field (z.coerce.number()…default(), see src/shared/config.ts) or a Number.isFinite check + `??`, never `||`.',
  },
];

// Baseline for the `pg.Pool` confinement ban: per-module pools drift — each
// invents its own max/timeout wiring and forgets the async 'error' listener
// (an idle pooled client's backend failure crashes the process without one).
// Only src/shared/db/pg-pool-factory.ts (createPgPool) may construct one.
// Repeat in every block that sets `no-restricted-syntax` (flat-config trap).
const restrictedSyntaxPoolBanBase = [
  {
    selector: "NewExpression[callee.object.name='pg'][callee.property.name='Pool']",
    message:
      'new pg.Pool(...) is confined to the shared factory (src/shared/db/pg-pool-factory.ts) — per-module pools bypass its sized/error-listener conventions. Use createPgPool(...) instead.',
  },
  {
    selector: "NewExpression[callee.name='Pool']",
    message:
      'new Pool(...) is confined to the shared factory (src/shared/db/pg-pool-factory.ts) — per-module pools bypass its sized/error-listener conventions. Use createPgPool(...) instead.',
  },
];

// Baseline for the test-support-isolation ban: a `*.testing.ts` module carries
// dev-only test deps (e.g. pglite); production code must never import one, or
// those deps leak into the prod graph. Repeat in every block that sets
// `no-restricted-imports` for production files (flat-config trap above).
const restrictedTestingImportPatternBase = [
  {
    regex: String.raw`\.testing\.js$`,
    message:
      'Test-support modules (*.testing.ts) are for tests only; production code must not import them (they carry dev-only test deps like pglite).',
  },
];

// Baseline for the Mastra confinement ban: Mastra is imported only by the
// agent module (src/infra/agent/**), so the agent can move to its own server
// without unpicking framework calls from the rest of the codebase. The one
// exception, @mastra/pg, is a SQL client and is confined to db/ by the SQL
// baseline instead. Repeat in every block that sets `no-restricted-imports`
// for production files outside the agent module (flat-config trap above).
const restrictedMastraImportPatternBase = [
  {
    group: ['@mastra/*', '!@mastra/pg'],
    message:
      'Mastra is imported only in the agent module (src/infra/agent/**) so the agent stays movable to its own server. Go through its entry file, src/infra/agent/index.ts (the AgentRuntime seam).',
  },
];

// Baseline for the agent-seam ban: outside the agent module, its entry file
// src/infra/agent/index.ts is the only importable file. That file IS the seam
// (AgentRuntime), and extraction swaps what sits behind it. Repeat in every
// block that sets `no-restricted-imports` for production files outside the
// agent module (flat-config trap above).
const restrictedAgentInternalsPatternBase = [
  {
    group: ['**/agent/**', '!**/agent/index.js'],
    message:
      'Import the agent only through its entry file, src/infra/agent/index.ts (the AgentRuntime seam), never its internals.',
  },
];

// Baseline for the fetch-without-signal ban: a hung upstream pins a
// resident-service slot forever. `fetch(url)` with no second argument at all
// is structurally incapable of ever carrying an AbortSignal — the simplest
// robust heuristic with zero false positives against signal-threading call
// sites. Repeat in every block that sets `no-restricted-syntax`.
const restrictedSyntaxFetchSignalBase = [
  {
    selector: "CallExpression[callee.name='fetch'][arguments.length<2]",
    message:
      'fetch(url) with no options argument can never be cancelled — a hung upstream pins a resident-service slot forever. Pass an AbortSignal, e.g. fetch(url, { signal }).',
  },
];

// Baseline for the raw-SQL-in-tests ban: a test that seeds or asserts through
// raw SQL re-spells a table's columns outside the schema, so a later column
// addition leaves it silently stale — and unlike a drizzle literal, it does
// not even fail to compile; it fails at runtime, inside a suite that is about
// something else. Seed through the db/ row factories
// (src/**/db/factories.testing.ts) and read through the drizzle builder
// instead. Repeat in every block that sets `no-restricted-syntax` for test
// files (flat-config trap above).
// (Line comments on purpose: the glob contains `*/`, which ends a block comment.)
//
// Banning only the prettiest spelling would just reroute the same INSERT
// through an uglier one, so the selectors below match on WHAT IS BEING PASSED
// rather than on the method receiving it: any call whose first argument is a
// string (or untagged template) that opens with a SQL statement keyword, plus
// the `sql` tag in both its bare and member forms. Keying on the argument is
// what makes this both broader and safer than a list of method names —
// `db.execute('insert into …')`, `client.query('…')`, and PGlite's
// `client.exec('…')` are all typed, one-line ways to do the banned thing and
// are all caught, while `.query('page=1')` (superagent's string overload,
// which this template's own HTTP tests use) and `.query({ … })` are left
// alone because neither carries SQL.
//
// What is NOT caught, and deliberately so: a statement assembled in a variable
// or by concatenation, and an aliased import (`import { sql as q }`). Those
// are circumvention rather than accident, and no syntactic rule reaches them —
// the ban raises the floor, it does not seal the room.
const RAW_SQL_STATEMENT_PATTERN = String.raw`^\s*(insert\s+into|update\s+\S+\s+set|delete\s+from|select\s|truncate\s|alter\s+table|create\s+(table|index|type|schema)|drop\s+(table|index|type|schema))`;

const RAW_SQL_IN_TESTS_MESSAGE =
  'Raw SQL in a test re-spells the schema at the call site and goes stale silently when a column is added. Seed rows via the db/ factories (src/**/db/factories.testing.ts) and query through the drizzle builder. Tests that genuinely cannot use the builder (constraint-rejection cases, harness-level session setup) are exempted by path in eslint.config.mjs.';

const restrictedSyntaxTestRawSqlBase = [
  // `sql`…`` and `client.sql`…`` — the tag carries the SQL whatever it holds.
  { selector: "TaggedTemplateExpression[tag.name='sql']", message: RAW_SQL_IN_TESTS_MESSAGE },
  {
    selector: "TaggedTemplateExpression[tag.property.name='sql']",
    message: RAW_SQL_IN_TESTS_MESSAGE,
  },
  // A SQL statement handed to ANY call as a plain string: .execute(...),
  // .query(...), .exec(...), sql.raw(...), whatever a driver names it.
  {
    selector: `CallExpression[arguments.0.value=/${RAW_SQL_STATEMENT_PATTERN}/i]`,
    message: RAW_SQL_IN_TESTS_MESSAGE,
  },
  // ...and the same as an untagged template literal.
  {
    selector: `CallExpression[arguments.0.quasis.0.value.raw=/${RAW_SQL_STATEMENT_PATTERN}/i]`,
    message: RAW_SQL_IN_TESTS_MESSAGE,
  },
];

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'web/**',
      '.tanstack/**',
      'node_modules/**',
      'coverage/**',
      // Declarations `tsc -b web` emits for the web type-check (tsconfig.refs.json).
      '.tsbuild/**',
      // Stryker's copy-of-the-repo sandbox + HTML report; transient,
      // regenerated by `npm run test:mutation`, never linted.
      '.stryker-tmp/**',
      'reports/**',
      // drizzle-kit generated migration metadata (SQL + journal snapshots).
      'src/infra/db/migrations/**',
    ],
  },
  // Suppression hygiene: a disable directive that suppresses nothing is an
  // error (ESLint defaults this to a mere warning, which `eslint .` passes).
  // Blanket disables with no rule names are banned by the oxlint layer
  // (unicorn/no-abusive-eslint-disable, probe-tested in
  // src/oxlint-guardrails.test.ts).
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
  },
  eslint.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.eslint.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { 'import-x': importX },
    settings: {
      // Without this, import-x only treats .js/.mjs/.cjs as parseable and
      // no-cycle silently skips every .ts module (the rule bails in
      // ExportMap.get). Guardrail: src/eslint-guardrails.test.ts.
      'import-x/extensions': ['.ts', '.js', '.mjs', '.cjs'],
      'import-x/resolver-next': [
        createTypeScriptImportResolver({ project: './tsconfig.eslint.json' }),
      ],
    },
    rules: {
      // Async safety — a service must never drop a promise.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/promise-function-async': 'error',

      // No silent escape hatches.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/no-unnecessary-condition': 'error',
      '@typescript-eslint/no-unsafe-type-assertion': 'error',
      '@typescript-eslint/ban-ts-comment': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',

      // Underscore-prefixed = deliberately unused (Express's 4-arity error
      // handler, destructuring rest) — same convention tsc's
      // noUnusedParameters honors.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],

      // Architecture: no import cycles, ever.
      // ignoreExternal: node_modules can't import back into src; walking it only costs time.
      'import-x/no-cycle': ['error', { ignoreExternal: true }],

      // Phantom-dependency ban: only declared runtime deps may be imported in
      // production code. A transitively-present package resolves locally but
      // breaks in the production container; devDeps (vitest, eslint, ...) are
      // allowed only in tests, setup, and tooling config.
      'import-x/no-extraneous-dependencies': [
        'error',
        {
          devDependencies: [
            '**/*.test.ts',
            '**/*.spec.ts',
            // Test-support modules (e.g. db/pglite.testing.ts): imported only by
            // tests, so they may use dev-only test deps like pglite — the same
            // allowance as *.test.ts, just factored out for reuse.
            '**/*.testing.ts',
            'vitest.setup.ts',
            '*.config.ts',
            '*.config.mjs',
            'eslint.config.mjs',
          ],
        },
      ],

      // Deterministic import order: canonical grouping kills import-shuffle
      // diff noise and most import merge conflicts. Autofixable.
      'import-x/order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', 'parent', 'sibling', 'index'],
          'newlines-between': 'never',
          alphabetize: { order: 'asc', caseInsensitive: true },
        },
      ],

      'no-restricted-properties': ['error', ...restrictedPropertiesBase],
    },
  },

  // Config hygiene: process.env may only be read in the config module.
  // Superset of the baseline — see the flat-config trap note.
  {
    files: ['src/**/*.ts'],
    ignores: ['src/shared/config.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        ...restrictedPropertiesBase,
        {
          object: 'process',
          property: 'env',
          message: 'Read env only via src/shared/config.ts.',
        },
      ],
    },
  },

  // Determinism (wall-clock) + the numeric-falsy env-parse footgun ban: both
  // are `no-restricted-syntax` bans over the same src/** scope (minus
  // clock.ts, which legitimately reads the wall clock), so they share one
  // block rather than two near-identical ones (flat-config trap above — a
  // second block at this same scope would just silently replace this one's
  // rules).
  {
    files: ['src/**/*.ts'],
    ignores: ['src/shared/clock.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...restrictedSyntaxWallClockBase,
        ...restrictedSyntaxNumericFalsyBase,
      ],
    },
  },

  // pg.Pool confinement: only src/shared/db/pg-pool-factory.ts may construct
  // one. Superset of the block above — see the flat-config trap note.
  {
    files: ['src/**/*.ts'],
    ignores: ['src/shared/clock.ts', 'src/shared/db/pg-pool-factory.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...restrictedSyntaxWallClockBase,
        ...restrictedSyntaxNumericFalsyBase,
        ...restrictedSyntaxPoolBanBase,
      ],
    },
  },

  // fetch(...) without an AbortSignal: production code only — tests may stub
  // fetch however they like. Superset of the block above — see the
  // flat-config trap note.
  {
    files: ['src/**/*.ts'],
    ignores: [
      'src/shared/clock.ts',
      'src/shared/db/pg-pool-factory.ts',
      '**/*.test.ts',
      '**/*.spec.ts',
      '**/*.testing.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...restrictedSyntaxWallClockBase,
        ...restrictedSyntaxNumericFalsyBase,
        ...restrictedSyntaxPoolBanBase,
        ...restrictedSyntaxFetchSignalBase,
      ],
    },
  },

  // Raw SQL in test and test-support files: seed through the db/ row factories
  // instead (src/infra/db/factories.testing.ts). `*.testing.ts` is in scope
  // deliberately — a seed helper that hides a raw INSERT one file away from
  // the test would otherwise walk straight past a test-file-only ban.
  //
  // This block is the LAST `no-restricted-syntax` match for test files, so it
  // must re-spread every baseline that has to keep holding there (flat-config
  // trap at the top of this file): wall-clock, numeric-falsy, and the pg.Pool
  // ban all apply to tests today and would be silently dropped by a block that
  // listed only the SQL selector. The fetch-signal ban is deliberately NOT
  // here: tests may stub fetch however they like (see the block above).
  //
  // The `ignores` entries are standing exemptions, not grandfathered ones, and
  // both name a case with NO builder form — the only justification that earns
  // one:
  //   - schema.test.ts proves the constraints actually reject bad rows (a NULL
  //     title, a status outside the enum); the invalid value is the entire
  //     point, and drizzle's types cannot express it.
  //   - pglite.testing.ts is the harness itself: session-level setup (`set time
  //     zone 'UTC'`) is not a row write and has no builder equivalent. A fork's
  //     schema-level test-support SQL — a `truncate … restart identity cascade`
  //     reset helper, a sequence reset — belongs in the same bucket and is
  //     exempted here, by path, with a comment saying why.
  // Both exemptions are whole-FILE, which is the honest cost of a path
  // exemption: an exempted file is also the one place a stray `insert into`
  // would be invisible. Keep them small and single-purpose for that reason —
  // the rule elsewhere is that seeding or reading a ROW goes through a factory
  // or the builder.
  {
    files: ['**/*.test.ts', '**/*.spec.ts', '**/*.testing.ts'],
    ignores: ['src/infra/db/schema.test.ts', 'src/infra/db/pglite.testing.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...restrictedSyntaxWallClockBase,
        ...restrictedSyntaxNumericFalsyBase,
        ...restrictedSyntaxPoolBanBase,
        ...restrictedSyntaxTestRawSqlBase,
      ],
    },
  },

  // SQL confinement: raw SQL clients and the ORM only in db/ modules.
  {
    files: ['src/**/*.ts'],
    ignores: ['src/**/db/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [...restrictedSqlImportPatternsBase] }],
    },
  },

  // Architecture boundary: domain/ is pure — no ambient side-effect globals in
  // any domain file, tests included. A domain/ edit must be physically unable
  // to do I/O (docs/adr/0002).
  {
    files: ['src/domain/**/*.ts'],
    rules: {
      // Superset of the baseline — see the flat-config trap note.
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'domain/ is pure: no network. The shell does I/O.' },
        { name: 'setTimeout', message: 'domain/ is pure: no timers. The shell owns time.' },
        { name: 'setInterval', message: 'domain/ is pure: no timers. The shell owns time.' },
        { name: 'setImmediate', message: 'domain/ is pure: no timers. The shell owns time.' },
        { name: 'process', message: 'domain/ is pure: no process access.' },
      ],
    },
  },
  // Production domain code: allowlist, not denylist. Only relative imports
  // within domain/ are permitted — no packages, no node builtins, no other
  // layers. If your domain genuinely needs a pure computation library, add a
  // narrowly-scoped exception here (negative-lookahead regex) plus a probe in
  // src/eslint-guardrails.test.ts proving strays are still banned.
  {
    files: ['src/domain/**/*.ts'],
    ignores: ['**/*.test.ts', '**/*.spec.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: String.raw`^(?!\.)`,
              message: 'domain/ is pure: only relative imports within domain/.',
            },
            {
              group: [
                '**/infra/**',
                '**/app/**',
                '**/api/**',
                '**/worker/**',
                '**/mcp/**',
                '**/shared/**',
              ],
              message: 'domain/ is pure: import only from domain/.',
            },
            // Superset of the SQL baseline — see the flat-config trap note. The
            // regex above already bans every package (so pg/drizzle are
            // covered), but the spread keeps the baseline intact if that regex
            // is ever loosened, and keeps the SQL-specific message.
            ...restrictedSqlImportPatternsBase,
          ],
        },
      ],
    },
  },
  // Domain tests: may import test tooling (vitest, fast-check), but still must
  // not escape into other layers — domain tests are plain-object scenarios,
  // no mocks, no I/O.
  {
    files: ['src/domain/**/*.{test,spec}.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          // Superset of the SQL baseline — see the flat-config trap note.
          patterns: [
            {
              group: [
                '**/infra/**',
                '**/app/**',
                '**/api/**',
                '**/worker/**',
                '**/mcp/**',
                '**/shared/**',
              ],
              message: 'domain/ tests are pure: no imports from other layers.',
            },
            ...restrictedSqlImportPatternsBase,
          ],
        },
      ],
    },
  },

  // Test-support isolation for the generic remainder: non-db, non-domain
  // PRODUCTION files not covered by a per-layer block below (the entrypoint
  // shells, any stray top-level src file). db/ needs the SQL patterns kept
  // legal, domain/ has its own stricter allowlist, and test/testing files
  // legitimately import the helpers. The SQL patterns are re-spread so this
  // block — which wins for these files (flat-config no-merge) — does not drop
  // SQL confinement.
  {
    files: ['src/**/*.ts'],
    ignores: ['src/**/db/**', 'src/domain/**', '**/*.test.ts', '**/*.spec.ts', '**/*.testing.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...restrictedSqlImportPatternsBase,
            ...restrictedTestingImportPatternBase,
            ...restrictedMastraImportPatternBase,
            ...restrictedAgentInternalsPatternBase,
          ],
        },
      ],
    },
  },

  // ── Layer boundaries (ADR-0002): dependencies point left only ─────────────
  // domain ← app ← infra ← entrypoints, with shared/ a leaf of confined seams.
  // Each block below is the LAST no-restricted-imports match for its files, so
  // it re-spreads every baseline that must keep holding there (flat-config
  // trap above). Probes: src/eslint-guardrails.test.ts "layer boundaries".

  // infra/ outside the db zone: may import app/ (it implements the ports app/
  // declares), shared/, and domain/ — never the entrypoint shells.
  {
    files: ['src/infra/**/*.ts'],
    ignores: ['src/**/db/**', '**/*.test.ts', '**/*.spec.ts', '**/*.testing.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...restrictedSqlImportPatternsBase,
            ...restrictedTestingImportPatternBase,
            ...restrictedMastraImportPatternBase,
            ...restrictedAgentInternalsPatternBase,
            {
              group: ['**/api/**', '**/worker/**', '**/mcp/**'],
              message:
                'infra/ must not import the entrypoint shells (api/, worker/) — they are the rightmost layer (ADR-0002).',
            },
          ],
        },
      ],
    },
  },
  // The agent module: the one home of Mastra imports, and blind to the API
  // around it (no entrypoints, no infra/http, no express, Better Auth, tRPC or
  // node:http), so it can move to its own server behind its AgentRuntime
  // seam. No infra/db either: the agent's own storage is injected, and app
  // data comes through app/ use cases. Comes after the infra/ block, so it is
  // the last no-restricted-imports match for these files and re-spreads every
  // baseline except the two agent bans (ADR-0007).
  {
    files: ['src/infra/agent/**/*.ts'],
    ignores: ['**/*.test.ts', '**/*.spec.ts', '**/*.testing.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...restrictedSqlImportPatternsBase,
            ...restrictedTestingImportPatternBase,
            {
              group: [
                '**/api/**',
                '**/worker/**',
                '**/mcp/**',
                '**/http/**',
                'express',
                'express/*',
                'better-auth',
                'better-auth/*',
                '@trpc/*',
                'node:http',
                'http',
              ],
              message:
                'The agent module knows nothing about the API that hosts it, so it can move to its own server. The API calls AgentRuntime with plain data, not the other way round.',
            },
            {
              group: ['**/db/**'],
              message:
                'The agent reaches app data through app/ use cases, and gets its own storage injected; it never imports db/ modules.',
            },
          ],
        },
      ],
    },
  },
  // db-zone production code (src/**/db/** except shared/db): SQL is legal
  // here — that is the zone's purpose — but .testing modules and the
  // entrypoints are still off-limits.
  {
    files: ['src/**/db/**/*.ts'],
    ignores: ['src/shared/db/**', '**/*.test.ts', '**/*.spec.ts', '**/*.testing.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...restrictedTestingImportPatternBase,
            ...restrictedMastraImportPatternBase,
            ...restrictedAgentInternalsPatternBase,
            {
              group: ['**/api/**', '**/worker/**', '**/mcp/**'],
              message:
                'db/ modules must not import the entrypoint shells (api/, worker/) — they are the rightmost layer (ADR-0002).',
            },
          ],
        },
      ],
    },
  },
  // Every table has created_at (src/infra/db/AGENTS.md). pgTable is
  // importable only in db/ modules, so the rule runs there. Tests are left
  // out: a test may describe a table we do not own (Mastra's, in
  // agent-store.test.ts) to query it. Probe: src/eslint-guardrails.test.ts
  // "tables have created_at".
  {
    files: ['src/**/db/**/*.ts'],
    ignores: ['**/*.test.ts', '**/*.spec.ts'],
    plugins: { db: dbPlugin },
    rules: { 'db/created-at': 'error' },
  },
  // shared/ outside its db zone: leaf seams (config, clock, logger). A shared
  // helper that imports app/ or infra/ drags the whole graph into every
  // consumer — banned.
  {
    files: ['src/shared/**/*.ts'],
    ignores: ['src/shared/db/**', '**/*.test.ts', '**/*.spec.ts', '**/*.testing.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...restrictedSqlImportPatternsBase,
            ...restrictedTestingImportPatternBase,
            ...restrictedMastraImportPatternBase,
            ...restrictedAgentInternalsPatternBase,
            {
              group: ['**/app/**', '**/infra/**', '**/api/**', '**/worker/**', '**/mcp/**'],
              message:
                'shared/ is a leaf layer: it must not import app/, infra/, or the entrypoints (ADR-0002).',
            },
          ],
        },
      ],
    },
  },
  // shared/db/ (the pool factory's home): the SQL exemption stands, the layer
  // rule does not.
  {
    files: ['src/shared/db/**/*.ts'],
    ignores: ['**/*.test.ts', '**/*.spec.ts', '**/*.testing.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...restrictedTestingImportPatternBase,
            ...restrictedMastraImportPatternBase,
            ...restrictedAgentInternalsPatternBase,
            {
              group: ['**/app/**', '**/infra/**', '**/api/**', '**/worker/**', '**/mcp/**'],
              message:
                'shared/ is a leaf layer: it must not import app/, infra/, or the entrypoints (ADR-0002).',
            },
          ],
        },
      ],
    },
  },
  // app/ production code: domain/ and shared/ only. Adapters are reached
  // through ports app/ declares and the shells inject — importing infra/
  // directly would weld the use-cases to an adapter.
  {
    files: ['src/app/**/*.ts'],
    ignores: ['**/*.test.ts', '**/*.spec.ts', '**/*.testing.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...restrictedSqlImportPatternsBase,
            ...restrictedTestingImportPatternBase,
            ...restrictedMastraImportPatternBase,
            ...restrictedAgentInternalsPatternBase,
            {
              group: ['**/infra/**', '**/api/**', '**/worker/**', '**/mcp/**'],
              message:
                'app/ depends on ports it declares; infra/ implements them. Inject the adapter from the shell instead of importing infra/ (ADR-0002).',
            },
          ],
        },
      ],
    },
  },
  // app/ tests: use-cases are tested against plain in-memory fakes, never real
  // adapters — importing infra/ from an app test defeats the port seam.
  {
    files: ['src/app/**/*.{test,spec}.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...restrictedSqlImportPatternsBase,
            {
              group: ['**/infra/**', '**/api/**', '**/worker/**', '**/mcp/**'],
              message:
                'app/ tests run against in-memory fakes of the ports, not infra/ adapters (AGENTS.md test discipline).',
            },
          ],
        },
      ],
    },
  },

  // Tests may relax a few rules for ergonomics.
  {
    files: ['**/*.test.ts', '**/*.spec.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },

  // Config files (this file, prettier/vitest config) are JS-ish tooling — turn
  // off typed rules that assume application code.
  {
    files: ['**/*.mjs', '*.config.ts'],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
