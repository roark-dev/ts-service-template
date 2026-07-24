/**
 * Drizzle schema — the single source of DDL truth. `npm run db:generate` diffs
 * this against the committed migrations in ./migrations; the pglite test
 * harness and the real migrator both apply THOSE migrations, so tests exercise
 * exactly what production runs.
 */
import { pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { TASK_STATUSES } from '../../domain/task.js';

// Spread keeps the domain tuple as the single source of truth; schema.test.ts
// pins the enum ⟷ domain lockstep.
export const taskStatus = pgEnum('task_status', [...TASK_STATUSES]);

export const tasks = pgTable('tasks', {
  id: uuid('id').primaryKey().defaultRandom(),
  title: text('title').notNull(),
  status: taskStatus('status').notNull(),
  // mode: 'string' — timestamps cross the repo boundary as ISO strings and are
  // converted to/from ms values with shared/clock's pure helpers; the db never
  // stamps its own now() (time is passed in as a value, clock discipline).
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
});
