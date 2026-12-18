/**
 * Drizzle schema — the single source of DDL truth. `npm run db:generate` diffs
 * this against the committed migrations in ./migrations; the pglite test
 * harness and the real migrator both apply THOSE migrations, so tests exercise
 * exactly what production runs.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type { Id } from '../../domain/id.js';
import { TASK_ID_PREFIX, TASK_STATUSES } from '../../domain/task.js';

// Spread keeps the domain tuple as the single source of truth; schema.test.ts
// pins the enum ⟷ domain lockstep.
export const taskStatus = pgEnum('task_status', [...TASK_STATUSES]);

// Better Auth's Drizzle adapter uses these property names. It supplies dates.
const dates = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});
export const member = pgTable('member', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull(),
  image: text('image'),
  ...dates(),
});
const userId = () => text('user_id').references(() => member.id, { onDelete: 'cascade' });
export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    userId: userId().notNull(),
    token: text('token').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    ...dates(),
  },
  (t) => [index('session_user_idx').on(t.userId)],
);
export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    userId: userId().notNull(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    password: text('password'),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    scope: text('scope'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    ...dates(),
  },
  (t) => [index('account_user_idx').on(t.userId)],
);
export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ...dates(),
  },
  (t) => [index('verification_identifier_idx').on(t.identifier)],
);

// --- Prefixed ids (ADR-0006). ---------------------------------------------
// `{prefix}_{uuidv7}` text: the database supplies the default with Postgres
// 18's built-in uuidv7(), so ids sort roughly by creation time; a caller may
// still supply its own. A `{table}_id_format` CHECK pins the prefix and UUID
// shape, and `$type` gives each table's id its own TypeScript type. The Better
// Auth tables above keep the plain text ids the auth library generates.

const UUID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

function prefixedId<P extends string>(prefix: P) {
  return text('id')
    .$type<Id<P>>()
    .primaryKey()
    .default(sql.raw(`('${prefix}_' || uuidv7())`));
}

function idFormat(table: string, prefix: string, id: AnyPgColumn) {
  return check(`${table}_id_format`, sql`${id} ~ ${sql.raw(`'^${prefix}_${UUID_PATTERN}$'`)}`);
}

export const tasks = pgTable(
  'tasks',
  {
    // Legacy tasks have no owner. No signed-in user can access them.
    userId: userId(),
    id: prefixedId(TASK_ID_PREFIX),
    title: text('title').notNull(),
    status: taskStatus('status').notNull(),
    // mode: 'string' — timestamps cross the repo boundary as ISO strings and are
    // converted to/from ms values with shared/clock's pure helpers; the db never
    // stamps its own now() (time is passed in as a value, clock discipline).
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
    // Soft delete: a set deleted_at hides the task from every repo read and
    // write (src/infra/db/AGENTS.md).
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  },
  (t) => [
    index('tasks_user_created_idx').on(t.userId, t.createdAt, t.id),
    idFormat('tasks', TASK_ID_PREFIX, t.id),
  ],
);
