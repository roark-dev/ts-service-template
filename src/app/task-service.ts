/**
 * Task use-cases: orchestration over the pure domain and the TaskRepo port.
 * app/ owns sequencing and policy wiring; it holds no SQL (lint-enforced) and
 * no HTTP shapes. The repo implementation lives in src/infra/db/task-repo.ts;
 * tests here run against a plain in-memory fake.
 */
import { InvalidTransitionError } from '../domain/errors.js';
import {
  canTransition,
  normalizeTitle,
  staleCutoffMs,
  type Task,
  type TaskId,
  type TaskStatus,
} from '../domain/task.js';
import type { Clock } from '../shared/clock.js';

export class TaskNotFoundError extends Error {
  constructor(readonly id: TaskId) {
    super(`Task not found: ${id}`);
    this.name = 'TaskNotFoundError';
  }
}

export class TaskChangedError extends Error {
  constructor(readonly id: TaskId) {
    super(`Task changed: ${id}`);
    this.name = 'TaskChangedError';
  }
}

/** The persistence port app/ depends on — implemented by infra/db/task-repo.ts. */
export interface TaskRepo {
  insert(row: {
    title: string;
    status: TaskStatus;
    createdAtMs: number;
    updatedAtMs: number;
  }): Promise<Task>;
  getById(id: TaskId): Promise<Task | undefined>;
  list(limit: number, offset?: number): Promise<Task[]>;
  setStatus(
    id: TaskId,
    status: TaskStatus,
    updatedAtMs: number,
    expected: TaskStatus,
  ): Promise<Task | undefined>;
  /** Cancel pending tasks created strictly before the cutoff; returns the count. */
  cancelStalePending(cutoffMs: number, updatedAtMs: number): Promise<number>;
}

export interface TaskService {
  createTask(title: string): Promise<Task>;
  getTask(id: TaskId): Promise<Task>;
  /**
   * List tasks oldest-first, at most `limit`. The cap is edge policy: the
   * wire contract (shared/tasks.ts) validates 1..MAX_LIST_LIMIT and
   * the limit arrives here as a value — the same pattern as time via Clock.
   */
  listTasks(limit: number, offset?: number): Promise<Task[]>;
  transitionTask(id: TaskId, to: TaskStatus): Promise<Task>;
  /** The worker's maintenance pass; returns how many tasks were canceled. */
  cancelStaleTasks(staleAfterMs: number): Promise<number>;
}

export function createTaskService(deps: { repo: TaskRepo; clock: Clock }): TaskService {
  const { repo, clock } = deps;
  return {
    async createTask(title) {
      const normalized = normalizeTitle(title);
      const nowMs = clock.nowMs();
      return repo.insert({
        title: normalized,
        status: 'pending',
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });
    },

    async getTask(id) {
      const task = await repo.getById(id);
      if (task === undefined) throw new TaskNotFoundError(id);
      return task;
    },

    async listTasks(limit, offset) {
      return repo.list(limit, offset);
    },

    async transitionTask(id, to) {
      const task = await repo.getById(id);
      if (task === undefined) throw new TaskNotFoundError(id);
      if (!canTransition(task.status, to)) {
        throw new InvalidTransitionError(task.status, to);
      }
      // The worker or another request may have moved the task since the read.
      const updated = await repo.setStatus(id, to, clock.nowMs(), task.status);
      if (updated === undefined) {
        if ((await repo.getById(id)) === undefined) throw new TaskNotFoundError(id);
        throw new TaskChangedError(id);
      }
      return updated;
    },

    async cancelStaleTasks(staleAfterMs) {
      const nowMs = clock.nowMs();
      return repo.cancelStalePending(staleCutoffMs(nowMs, staleAfterMs), nowMs);
    },
  };
}
