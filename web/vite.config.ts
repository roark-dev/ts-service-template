import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import { readEnv } from './src/env.ts';

export default defineConfig(({ mode }) => {
  const { API_ORIGIN, ...client } = readEnv(loadEnv(mode, '..', ''));
  const proxy = { '/trpc': API_ORIGIN, '/api/auth': API_ORIGIN };
  return {
    envDir: '..',
    ssr: { noExternal: true },
    // Keep React cacheable across application edits. The browser test still
    // counts it and every other chunk in the same initial-load budget.
    environments: {
      client: {
        build: {
          rolldownOptions: {
            output: {
              codeSplitting: {
                groups: [
                  {
                    name: 'react-runtime',
                    test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                  },
                ],
              },
            },
          },
        },
      },
    },

    define: { SSR_API_ORIGIN: JSON.stringify(API_ORIGIN), PUBLIC_ENV: JSON.stringify(client) },
    server: { port: 5173, strictPort: true, proxy },
    preview: { port: 5173, strictPort: true, proxy },
    plugins: [tailwindcss(), mode !== 'test' && tanstackStart(), react()],
    test: {
      environment: 'jsdom',
      include: ['src/**/*.test.{ts,tsx}', 'playground/**/*.test.{ts,tsx}'],
      coverage: {
        provider: 'v8',
        include: ['src/features/*/{logic,stores,hooks}/**/*.{ts,tsx}', 'src/lib/useMountEffect.ts'],
        exclude: ['**/*.test.{ts,tsx}'],
        thresholds: {
          perFile: true,
          'src/features/*/logic/**': { lines: 90, functions: 90, statements: 90, branches: 90 },
          'src/features/*/stores/**': { lines: 90, functions: 90, statements: 90, branches: 90 },
          'src/features/*/hooks/**': { lines: 80, functions: 80, statements: 80, branches: 80 },
          'src/lib/useMountEffect.ts': { lines: 80, functions: 80, statements: 80, branches: 80 },
        },
      },
    },
  };
});
