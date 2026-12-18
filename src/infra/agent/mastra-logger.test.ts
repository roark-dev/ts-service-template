import { describe, expect, it } from 'vitest';
import { capturingLogger } from '../../shared/logger.testing.js';
import { createMastraLogger } from './mastra-logger.js';

describe('createMastraLogger', () => {
  it('writes each level to our pino logger, tagged as mastra', () => {
    const { logger, lines } = capturingLogger('debug');
    const mastra = createMastraLogger(logger);
    mastra.debug('d');
    mastra.info('i');
    mastra.warn('w');
    mastra.error('e');
    expect(lines.map((l) => [l.level, l.msg, l['component']])).toEqual([
      [20, 'd', 'mastra'],
      [30, 'i', 'mastra'],
      [40, 'w', 'mastra'],
      [50, 'e', 'mastra'],
    ]);
  });

  it("merges Mastra's single context object into the line and serializes its error", () => {
    const { logger, lines } = capturingLogger();
    createMastraLogger(logger).error('Error in agent stream', {
      runId: 'run-1',
      error: new Error('boom'),
    });
    expect(lines[0]).toMatchObject({
      msg: 'Error in agent stream',
      runId: 'run-1',
      error: { type: 'Error', message: 'boom' },
    });
  });

  it('serializes a bare error under err and keeps any other arguments as a list', () => {
    const { logger, lines } = capturingLogger();
    const mastra = createMastraLogger(logger);
    mastra.error('failed', new Error('bare'));
    mastra.info('several', 1, 'two');
    expect(lines[0]).toMatchObject({ err: { type: 'Error', message: 'bare' } });
    expect(lines[1]).toMatchObject({ args: [1, 'two'] });
  });

  it('respects our logger level', () => {
    const { logger, lines } = capturingLogger('warn');
    createMastraLogger(logger).info('quiet');
    expect(lines).toEqual([]);
  });
});
