import { describe, expect, it } from 'vitest';
import { createLogger, loggerOptions } from './logger.js';

describe('loggerOptions', () => {
  it('builds plain JSON options by default (no transport)', () => {
    const options = loggerOptions({ level: 'info', job: 'api' });
    expect(options.level).toBe('info');
    expect(options.base).toEqual({ job: 'api' });
    expect(options.transport).toBeUndefined();
  });

  it('wires the pino-pretty transport only on explicit pretty: true', () => {
    const options = loggerOptions({ level: 'debug', job: 'worker', pretty: true });
    expect(options.transport).toMatchObject({ target: 'pino-pretty' });
  });
});

describe('createLogger', () => {
  it('creates a leveled logger stamped with the job binding', () => {
    const logger = createLogger({ level: 'silent', job: 'api' });
    expect(logger.level).toBe('silent');
    expect(logger.bindings()).toMatchObject({ job: 'api' });
  });
});
