/**
 * One-shot migration runner against real Postgres (`npm run db:migrate`).
 * Coverage-excluded wiring shell (vitest.config.ts): the migrator × committed-
 * migrations path is proven against pglite in schema.test.ts; this entry only
 * binds it to a live DATABASE_URL.
 */
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { loadConfig } from '../../shared/config.js';
import { createPgPool } from '../../shared/db/pg-pool-factory.js';
import { createLogger } from '../../shared/logger.js';

const config = loadConfig();
const logger = createLogger({ level: config.logLevel, job: 'migrate', pretty: config.logPretty });
const pool = createPgPool({ connectionString: config.databaseUrl });

try {
  await migrate(drizzle(pool), {
    migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)),
  });
  logger.info('migrations applied');
} finally {
  await pool.end();
}
