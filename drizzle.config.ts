/**
 * drizzle-kit config — used for `generate` only: migrations are applied by
 * src/infra/db/migrate.ts (real Postgres) and by the pglite test harness
 * (src/infra/db/pglite.testing.ts), never by drizzle-kit talking to a live DB
 * from a dev machine.
 *
 * The Postgres major is pinned across pglite / docker-compose / production —
 * keep them in lockstep when upgrading (@electric-sql/pglite embeds a specific
 * major; docker-compose.yml pins the same one).
 */
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: ['./src/infra/db/schema.ts'],
  out: './src/infra/db/migrations',
  strict: true,
  verbose: true,
});
