/**
 * Mastra's components log through their own console logger by default. This
 * adapter sends those lines to our pino logger instead: structured, levelled
 * and tagged `component: 'mastra'`, with no extra dependency.
 */
import { MastraLogger, type IMastraLogger } from '@mastra/core/logger';
import pino from 'pino';
import type { Logger } from '../../shared/logger.js';

/**
 * Mastra calls `logger.error('message', { error, runId, ... })`. A single
 * context object becomes the line's fields; a bare Error goes under `err`
 * (pino's standard key); anything else is kept as a list.
 */
function fieldsOf(args: unknown[]): object {
  const [first] = args;
  if (args.length === 1 && first instanceof Error) return { err: first };
  if (args.length === 1 && typeof first === 'object' && first !== null) return first;
  return args.length === 0 ? {} : { args };
}

class PinoMastraLogger extends MastraLogger {
  readonly #log: Logger;

  constructor(log: Logger) {
    super({ name: 'mastra' });
    // Mastra puts errors under `error`, which pino serializes only on request.
    this.#log = log.child(
      { component: 'mastra' },
      { serializers: { error: pino.stdSerializers.err } },
    );
  }

  debug(message: string, ...args: unknown[]): void {
    this.#log.debug(fieldsOf(args), message);
  }

  info(message: string, ...args: unknown[]): void {
    this.#log.info(fieldsOf(args), message);
  }

  warn(message: string, ...args: unknown[]): void {
    this.#log.warn(fieldsOf(args), message);
  }

  error(message: string, ...args: unknown[]): void {
    this.#log.error(fieldsOf(args), message);
  }
}

export function createMastraLogger(log: Logger): IMastraLogger {
  return new PinoMastraLogger(log);
}
