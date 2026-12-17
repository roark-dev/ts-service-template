/**
 * The task model: the pure decision core of the example vertical slice.
 *
 * domain/ modules are plain data + pure functions — no I/O, no clock reads, no
 * randomness (all lint-enforced, see eslint.config.mjs "domain/ is pure").
 * Time arrives as a value (`nowMs`), identity is assigned by the db layer.
 */
import { InvalidTitleError } from './errors.js';
import type { Id } from './id.js';

export const TASK_STATUSES = ['pending', 'in_progress', 'done', 'canceled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_ID_PREFIX = 'tsk';
export type TaskId = Id<typeof TASK_ID_PREFIX>;

export interface Task {
  readonly id: TaskId;
  readonly title: string;
  readonly status: TaskStatus;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

/** The full transition graph — a terminal status allows no exits. */
const ALLOWED_TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
  pending: ['in_progress', 'canceled'],
  in_progress: ['done', 'canceled'],
  done: [],
  canceled: [],
};

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function isTerminal(status: TaskStatus): boolean {
  return ALLOWED_TRANSITIONS[status].length === 0;
}

export const MAX_TITLE_LENGTH = 200;

/**
 * Normalize and validate a task title: trimmed, non-empty, bounded. Returns
 * the normalized title; throws InvalidTitleError otherwise.
 */
export function normalizeTitle(raw: string): string {
  const title = raw.trim();
  if (title.length === 0) {
    throw new InvalidTitleError('must not be empty');
  }
  if (title.length > MAX_TITLE_LENGTH) {
    throw new InvalidTitleError(`must be at most ${String(MAX_TITLE_LENGTH)} characters`);
  }
  return title;
}

/**
 * The cutoff for staleness: a pending task CREATED before this instant is
 * eligible for auto-cancellation by the worker. Pure arithmetic on values —
 * the caller supplies `nowMs` from the Clock.
 */
export function staleCutoffMs(nowMs: number, staleAfterMs: number): number {
  if (staleAfterMs <= 0) {
    throw new RangeError(`staleAfterMs must be positive, got ${String(staleAfterMs)}`);
  }
  return nowMs - staleAfterMs;
}
