import { z } from 'zod';
import { MAX_TITLE_LENGTH, TASK_ID_PREFIX, TASK_STATUSES } from '../domain/task.js';
import { prefixedId } from './id.js';

/**
 * The list cap is edge policy and lives here, not in the use-case module:
 * TaskService.listTasks receives it as a value (the same pattern as time via
 * Clock). ListQuery enforces the bound — the service trusts its caller.
 */
export const MAX_LIST_LIMIT = 100;

// --- Ingress: request schemas. Strict everywhere — unknown fields and
// unknown query params are rejected, not silently dropped.

export const CreateTaskBody = z.strictObject({
  title: z.string().trim().min(1, 'Enter a task title.').max(MAX_TITLE_LENGTH),
});
const taskId = prefixedId(TASK_ID_PREFIX);
export const TaskId = z.strictObject({ id: taskId });
export const TransitionBody = TaskId.extend({ to: z.enum(TASK_STATUSES) });
export const ListQuery = z.strictObject({
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().min(1).max(MAX_LIST_LIMIT).default(MAX_LIST_LIMIT),
});

// --- Egress: response schemas. Parsing on the way out both validates and
// PROJECTS — z.object strips undeclared keys, so a field reaches the wire
// only by being declared here.

export const TaskWire = z.object({
  id: taskId,
  title: z.string(),
  status: z.enum(TASK_STATUSES),
  createdAtMs: z.number(),
  updatedAtMs: z.number(),
});
/** Oldest first (created_at, then id — see infra/db/task-repo.ts `list`). */
export const TaskListWire = z.array(TaskWire).max(MAX_LIST_LIMIT);
