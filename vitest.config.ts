import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    include: ['src/**/*.{test,spec}.ts'],
    setupFiles: ['./vitest.setup.ts'],
    // `--changed` (the pre-push hook's test scoping) only follows the import
    // graph. These files are read at RUNTIME by tests (fs, execFileSync,
    // drizzle migrationsFolder), so edits to them must force a full rerun or
    // the hook green-lights untested changes. Globs are matched against
    // absolute paths → every entry is **/-anchored; this option REPLACES
    // vitest's defaults, so package.json and the vitest configs are re-listed
    // here.
    forceRerunTriggers: [
      '**/src/infra/db/migrations/**', // schema/constraint tests run committed migrations
      '**/eslint.config.mjs', // guardrail self-tests lint probes through the real configs
      '**/.oxlintrc.json',
      '**/knip.json',
      '**/vitest.config.ts',
      '**/vitest.setup.ts',
      '**/stryker.config.mjs',
      '**/package.json',
      '**/package-lock.json',
      '**/tsconfig*.json',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      // Without `include`, Vitest measures only files a test happens to
      // import — an untested new module would be invisible to the report and
      // to every threshold below. With it, unimported files count as 0%.
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.{test,spec}.ts',
        // Test-support modules (e.g. db/pglite.testing.ts): scaffolding
        // imported ONLY by tests, the same category as *.test.ts above. They
        // carry no production code, so they are not coverage-gated (and would
        // otherwise be pulled under the db/ 100% threshold as pure fixtures).
        'src/**/*.testing.ts',
        // --- Wiring-shell excludes: no decision-shaped code. Each exists only
        // to wire tested seams to a process; anything with logic must be
        // pulled OUT into a covered module before its shell earns an entry
        // here. Every entry needs a justification comment like these.
        //
        // Thin real-Postgres entry wrapper over drizzle's migrator; the
        // migrator × committed-migrations path is proven against pglite in
        // src/infra/db/schema.test.ts.
        'src/infra/db/migrate.ts',
        // Logic-free pg + drizzle-orm/node-postgres adapter over the tested
        // db/ seams. pglite (the test driver) exposes no wire protocol for
        // `pg` to dial, so unit-covering this file would mean faking the
        // driver it exists to wrap; every query behind it is proven on pglite.
        'src/infra/db/live-db.ts',
        // Entry wiring: load config, construct dependencies, install signal
        // handlers, start the server/loop. Every decision unit lives behind a
        // tested seam (infra/http/app.ts, app/run-loop.ts, app/task-service.ts);
        // nothing to unit-test without standing up the whole process.
        'src/api/index.ts',
        'src/worker/index.ts',
        // Only connects stdio. The same MCP tools run over linked transports in server.test.ts.
        'src/mcp/index.ts',
      ],
      // Thresholds are RATCHETS: they defend a reached state, never an
      // aspiration (docs/adr/0003). Raise them as real coverage rises; never
      // lower one to make a change pass — pull the untestable wiring out into
      // an excluded shell (with a justification comment above) instead.
      thresholds: {
        // perFile stops an aggregate from hiding one untested module.
        perFile: true,
        // SQL confinement: every SQL query lives in a db/ module (enforced by
        // the no-restricted-imports ban in eslint.config.mjs) and is fully
        // covered by tests against pglite. An untested query is a bug.
        'src/**/db/**/*.ts': { statements: 100, branches: 100, functions: 100, lines: 100 },
        // domain/ is the pure decision core — its tests are cheap
        // (plain-object in/out), so full coverage is the floor, not a stretch.
        'src/domain/**/*.ts': { statements: 100, branches: 100, functions: 100, lines: 100 },
        // Global per-file floor. The template itself ships at 100% everywhere
        // non-excluded (see the report), but the floor is deliberately 90:
        // headroom so a fork's first hard-to-cover adapter is a judgment call,
        // not a forced ratchet violation. Floors only ever move UP from here
        // (ADR-0003) — raise them as your real per-file floor rises; the db/
        // and domain/ globs above are the non-negotiable 100s.
        statements: 90,
        branches: 90,
        functions: 90,
        lines: 90,
      },
    },
  },
});
