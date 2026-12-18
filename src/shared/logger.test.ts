import { describe, expect, it } from 'vitest';
import { createLogger, loggerOptions } from './logger.js';
import { capturingLogger } from './logger.testing.js';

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

describe('redaction', () => {
  it("drops an API call error's request body, response headers and body, under err or error", () => {
    const { logger, lines } = capturingLogger();
    const leak = {
      message: 'Bad Gateway',
      requestBodyValues: { messages: ['SECRET'] },
      responseHeaders: { 'x-secret': 'SECRET' },
      responseBody: 'SECRET',
    };
    logger.error({ err: leak }, 'ours');
    logger.error({ error: leak }, 'mastra');
    expect(JSON.stringify(lines)).not.toContain('SECRET');
    expect(lines[0]?.['err']).toMatchObject({ message: 'Bad Gateway' });
    expect(lines[1]?.['error']).toEqual({ message: 'Bad Gateway' });
  });
});
