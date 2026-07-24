import { defineConfig } from 'vitest/config';

// Stryker-only vitest config: just the domain suites (the mutation scope in
// stryker.config.mjs), no coverage — thresholds would fail on the unrun rest
// of the tree.
export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    include: ['src/domain/**/*.{test,spec}.ts'],
    setupFiles: ['./vitest.setup.ts'],
  },
});
