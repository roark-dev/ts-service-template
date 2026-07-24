import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const VALID_ENV = { DATABASE_URL: 'postgres://user:pass@localhost:5432/app' };

describe('loadConfig', () => {
  it('applies defaults with only the required variables set', () => {
    const config = loadConfig(VALID_ENV);
    expect(config).toEqual({
      databaseUrl: 'postgres://user:pass@localhost:5432/app',
      port: 3000,
      logLevel: 'info',
      logPretty: false,
      workerIntervalMs: 60_000,
      taskStaleAfterMs: 86_400_000,
      shutdownGraceMs: 10_000,
    });
  });

  it('parses explicit values, coercing numerics from strings', () => {
    const config = loadConfig({
      ...VALID_ENV,
      PORT: '8080',
      LOG_LEVEL: 'debug',
      LOG_PRETTY: 'true',
      WORKER_INTERVAL_MS: '500',
      TASK_STALE_AFTER_MS: '60000',
      SHUTDOWN_GRACE_MS: '0',
    });
    expect(config.port).toBe(8080);
    expect(config.logLevel).toBe('debug');
    expect(config.logPretty).toBe(true);
    expect(config.workerIntervalMs).toBe(500);
    expect(config.taskStaleAfterMs).toBe(60_000);
    expect(config.shutdownGraceMs).toBe(0);
  });

  it('rejects a missing DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(/Invalid configuration/);
  });

  it('rejects a non-postgres DATABASE_URL', () => {
    expect(() => loadConfig({ DATABASE_URL: 'mysql://localhost/app' })).toThrow(
      /Invalid configuration/,
    );
  });

  it('rejects an out-of-range port instead of silently substituting a default', () => {
    expect(() => loadConfig({ ...VALID_ENV, PORT: '0' })).toThrow(/Invalid configuration/);
    expect(() => loadConfig({ ...VALID_ENV, PORT: '70000' })).toThrow(/Invalid configuration/);
  });

  it('rejects a non-numeric numeric field', () => {
    expect(() => loadConfig({ ...VALID_ENV, WORKER_INTERVAL_MS: 'often' })).toThrow(
      /Invalid configuration/,
    );
  });

  it('rejects an unknown LOG_PRETTY value rather than treating it as false', () => {
    expect(() => loadConfig({ ...VALID_ENV, LOG_PRETTY: 'yes' })).toThrow(/Invalid configuration/);
  });
});
