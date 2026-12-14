import {
  canTransition,
  isTerminal,
  TASK_STATUSES,
  type TaskStatus,
} from '../../../../../src/domain/task';

export const filters = ['all', 'active', 'closed'] as const;
export type Filter = (typeof filters)[number];
export function matchesFilter(filter: Filter, status: TaskStatus) {
  return filter === 'all' || (filter === 'closed') === isTerminal(status);
}
export function actionsFor(status: TaskStatus) {
  return TASK_STATUSES.filter((to) => canTransition(status, to));
}
