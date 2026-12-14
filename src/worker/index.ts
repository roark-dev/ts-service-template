/**
 * Background worker entrypoint (`npm run worker`): periodically cancels stale
 * pending tasks. Coverage-excluded wiring shell (vitest.config.ts): the loop
 * control flow lives in app/run-loop.ts and the maintenance decision in
 * app/task-service.ts + infra/db/task-repo.ts — all covered. This shell only
 * binds them to a process and its signals.
 */
import { startLoop } from '../app/run-loop.js';
import { createTaskService } from '../app/task-service.js';
import { connectLiveDb } from '../infra/db/live-db.js';
import { createTaskRepo } from '../infra/db/task-repo.js';
import { systemClock } from '../shared/clock.js';
import { loadConfig } from '../shared/config.js';
import { createLogger } from '../shared/logger.js';

const config = loadConfig();
const logger = createLogger({ level: config.logLevel, job: 'worker', pretty: config.logPretty });

const live = connectLiveDb({
  connectionString: config.databaseUrl,
  onError: (err) => {
    logger.error({ err }, 'pg pool error');
  },
});
const tasks = createTaskService({ repo: createTaskRepo(live.db, null), clock: systemClock });

const loop = startLoop({
  intervalMs: config.workerIntervalMs,
  tick: async () => {
    const canceled = await tasks.cancelStaleTasks(config.taskStaleAfterMs);
    if (canceled > 0) logger.info({ canceled }, 'canceled stale tasks');
  },
  onTickError: (err) => {
    logger.error({ err }, 'maintenance tick failed');
  },
});
logger.info({ intervalMs: config.workerIntervalMs }, 'worker loop started');

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  const deadline = setTimeout(() => {
    logger.error('shutdown grace period elapsed; forcing exit');
    process.exit(1);
  }, config.shutdownGraceMs);
  deadline.unref();
  loop.stop();
  loop.done
    .then(async () => live.close())
    .catch((err: unknown) => {
      logger.error({ err }, 'error during shutdown');
    })
    .finally(() => {
      clearTimeout(deadline);
      logger.info('shutdown complete');
    });
}

process.on('SIGINT', () => {
  shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});
