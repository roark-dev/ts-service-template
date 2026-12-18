/**
 * Storage for the agent's conversation memory: Mastra's PostgresStore on
 * our shared pool. Mastra creates and migrates its own tables on
 * first use, so they live in a dedicated schema, out of our Drizzle
 * migrations and out of `public`.
 */
import { PostgresStore } from '@mastra/pg';
import type pg from 'pg';

export const AGENT_SCHEMA = 'mastra';

export function createAgentStore(pool: pg.Pool): PostgresStore {
  return new PostgresStore({ id: 'agent', pool, schemaName: AGENT_SCHEMA });
}
