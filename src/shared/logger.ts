/**
 * Shared pino logger. Structured JSON to stdout by default — shippable to any
 * log pipeline. Keep hot-path firehoses OUT of logs: sample high-volume
 * payloads, never DEBUG-log every message.
 */
import pino, { type Level, type Logger, type LoggerOptions } from 'pino';

export type { Logger };

export interface CreateLoggerOptions {
  readonly level: Level | 'silent';
  /** Stamped on every line as `job` so multi-service logs stay attributable. */
  readonly job: string;
  /**
   * Pretty-printing is an EXPLICIT decision fed from the `LOG_PRETTY` config
   * flag — NOT ambient `process.stdout.isTTY`. `pino-pretty` is a
   * devDependency absent from the `--omit=dev` production image; pino resolves
   * the transport target at creation, so ambient TTY detection would crash the
   * process the moment an operator attaches a terminal (`docker run -it`).
   * Only set `pretty: true` in a local dev shell where `pino-pretty` is
   * installed.
   */
  readonly pretty?: boolean;
}

/** Pure options assembly, split out so the pretty/plain branch is unit-testable
 *  without spawning pino-pretty's worker thread. */
export function loggerOptions(opts: CreateLoggerOptions): LoggerOptions {
  return {
    level: opts.level,
    base: { job: opts.job },
    timestamp: pino.stdTimeFunctions.isoTime,
    ...(opts.pretty === true
      ? {
          transport: {
            target: 'pino-pretty',
            options: { colorize: true, translateTime: 'SYS:HH:MM:ss.l' },
          },
        }
      : {}),
  };
}

export function createLogger(opts: CreateLoggerOptions): Logger {
  return pino(loggerOptions(opts));
}
