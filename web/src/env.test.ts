import { expect, it } from 'vitest';
import { readEnv } from './env';

it('accepts local origins, strips secrets and rejects malformed telemetry config', () => {
  const env = readEnv({
    API_ORIGIN: 'http://127.0.0.1:3000',
    BETTER_AUTH_SECRET: 'secret',
    DATABASE_URL: 'private',
  });
  expect(env).toEqual({
    API_ORIGIN: 'http://127.0.0.1:3000',
    VITE_POSTHOG_HOST: 'https://us.i.posthog.com',
  });
  expect(() => readEnv({ VITE_FARO_URL: 'invalid' })).toThrow();
  expect(() => readEnv({ API_ORIGIN: 'https://example.org/unsafe' })).toThrow();
});
