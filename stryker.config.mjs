// Stryker mutation testing. Scoped to the pure domain core, where a passing
// line-coverage % does not prove the assertions actually pin the logic —
// mutation adequacy does. Grow the `mutate` list as load-bearing pure modules
// accrete; keep I/O-heavy layers out (their correctness is pinned by
// pglite/supertest tests, and mutating them is slow for little signal).
// Run on demand: `npm run test:mutation`. Not part of `npm run check`
// (mutation runs are minutes, not seconds).
export default {
  packageManager: 'npm',
  testRunner: 'vitest',
  reporters: ['clear-text', 'progress'],
  mutate: ['src/domain/**/*.ts', '!src/domain/**/*.{test,spec}.ts'],
  vitest: {
    // A domain-only, coverage-free vitest config so each mutant re-runs just
    // the relevant suites (fast, deterministic) without tripping the repo
    // coverage thresholds on the unrun rest of the tree.
    configFile: 'vitest.stryker.config.ts',
  },
  thresholds: { high: 95, low: 85, break: 85 },
  concurrency: 4,
  timeoutMS: 60000,
};
