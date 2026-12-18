/**
 * A real pino logger, built from the production options (redaction included),
 * whose lines are collected in memory for assertions.
 */
import pino from 'pino';
import { z } from 'zod';
import { loggerOptions, type Logger } from './logger.js';

/** JSON.parse yields `any`; each captured line is validated at the edge. */
const LogLine = z.looseObject({ level: z.number(), msg: z.string() });
export type LogLine = z.infer<typeof LogLine>;

export function capturingLogger(level: pino.Level = 'info'): {
  logger: Logger;
  lines: LogLine[];
} {
  const lines: LogLine[] = [];
  const logger = pino(
    { ...loggerOptions({ level, job: 'test' }), base: {} },
    {
      write: (s: string) => {
        lines.push(LogLine.parse(JSON.parse(s)));
      },
    },
  );
  return { logger, lines };
}
