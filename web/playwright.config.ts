import { randomBytes } from 'node:crypto';
import { defineConfig } from '@playwright/test';
import { z } from 'zod';

const database = z
  .url({ protocol: /^postgres(ql)?$/ })
  .optional()
  .parse(process.env['TEST_DATABASE_URL']);
const baseURL = 'http://localhost:5173';
export default defineConfig({
  testDir: './e2e',
  outputDir: '../test-results',
  use: { baseURL, trace: 'retain-on-failure' },
  webServer: [
    {
      command: 'npm run db:migrate && node dist/api/index.js',
      cwd: '..',
      url: 'http://127.0.0.1:3000/health',
      env: {
        DATABASE_URL: database ?? '',
        BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
        APP_ORIGIN: baseURL,
        PORT: '3000',
        LOG_LEVEL: 'warn',
      },
    },
    { command: 'npm run preview:web', cwd: '..', url: baseURL },
  ],
});
