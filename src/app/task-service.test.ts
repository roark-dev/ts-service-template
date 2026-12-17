import { describe, expect, it } from 'vitest';
import { InvalidTitleError, InvalidTransitionError } from '../domain/errors.js';
import type { Task, TaskStatus } from '../domain/task.js';
import type { Clock } from '../shared/clock.js';
import {
  createTaskService,
  TaskChangedError,
  TaskNotFoundError,
  type TaskRepo,
} from './task-service.js';

/** Deterministic clock: each read advances 1ms so ordering is observable. */
function tickingClock(startMs: number): Clock {
  let now = startMs;
  return { nowMs: () => now++ };
}

/** Plain in-memory TaskRepo fake — no mocks, just a Map. */
function inMemoryRepo(): TaskRepo & { rows: Map<string, Task> } {
  const rows = new Map<string, Task>();
  let nextId = 1;
  return {
    rows,
    insert: async (row) => {
      const task: Task = { id: `tsk_${String(nextId++)}`, ...row };
      rows.set(task.id, task);
      return Promise.resolve(task);
    },
    getById: async (id) => Promise.resolve(rows.get(id)),
    list: async (limit, offset = 0) =>
      Promise.resolve(
        [...rows.values()]
          .toSorted((a, b) => a.createdAtMs - b.createdAtMs)
          .slice(offset, offset + limit),
      ),
    setStatus: async (id, status, updatedAtMs, expected) => {
      const existing = rows.get(id);
      if (existing?.status !== expected) return Promise.resolve(undefined);
      const updated: Task = { ...existing, status, updatedAtMs };
      rows.set(id, updated);
      return Promise.resolve(updated);
    },
    cancelStalePending: async (cutoffMs, updatedAtMs) => {
      let count = 0;
      for (const [id, task] of rows) {
        if (task.status === 'pending' && task.createdAtMs < cutoffMs) {
          rows.set(id, { ...task, status: 'canceled', updatedAtMs });
          count++;
        }
      }
      return Promise.resolve(count);
    },
  };
}

function makeService(startMs = 1_000_000) {
  const repo = inMemoryRepo();
  const service = createTaskService({ repo, clock: tickingClock(startMs) });
  return { repo, service };
}

describe('createTask', () => {
  it('normalizes the title and stamps both timestamps from the clock', async () => {
    const { service } = makeService(5_000);
    const task = await service.createTask('  ship it  ');
    expect(task.title).toBe('ship it');
    expect(task.status).toBe('pending');
    expect(task.createdAtMs).toBe(5_000);
    expect(task.updatedAtMs).toBe(5_000);
  });

  it('propagates domain title validation', async () => {
    const { service } = makeService();
    await expect(service.createTask('   ')).rejects.toBeInstanceOf(InvalidTitleError);
  });
});

describe('getTask', () => {
  it('returns an existing task and throws TaskNotFoundError for a missing one', async () => {
    const { service } = makeService();
    const created = await service.createTask('a');
    await expect(service.getTask(created.id)).resolves.toEqual(created);
    await expect(service.getTask('tsk_nope')).rejects.toBeInstanceOf(TaskNotFoundError);
  });
});

describe('listTasks', () => {
  it('lists tasks in creation order', async () => {
    const { service } = makeService();
    await service.createTask('first');
    await service.createTask('second');
    const titles = (await service.listTasks(10)).map((t) => t.title);
    expect(titles).toEqual(['first', 'second']);
  });

  it('passes the caller-supplied limit through to the repo', async () => {
    const { service } = makeService();
    await service.createTask('first');
    await service.createTask('second');
    await service.createTask('third');
    const titles = (await service.listTasks(2)).map((t) => t.title);
    expect(titles).toEqual(['first', 'second']);
    expect((await service.listTasks(2, 2)).map((task) => task.title)).toEqual(['third']);
  });
});

describe('transitionTask', () => {
  it('applies a legal transition and bumps updatedAtMs', async () => {
    const { service } = makeService(1_000);
    const created = await service.createTask('a');
    const moved = await service.transitionTask(created.id, 'in_progress');
    expect(moved.status).toBe('in_progress');
    expect(moved.updatedAtMs).toBeGreaterThan(created.updatedAtMs);
  });

  it('rejects an illegal transition with the domain error (repo untouched)', async () => {
    const { repo, service } = makeService();
    const created = await service.createTask('a');
    await expect(service.transitionTask(created.id, 'done')).rejects.toBeInstanceOf(
      InvalidTransitionError,
    );
    expect(repo.rows.get(created.id)?.status).toBe('pending');
  });

  it('throws TaskNotFoundError for a missing task', async () => {
    const { service } = makeService();
    await expect(service.transitionTask('tsk_nope', 'in_progress')).rejects.toBeInstanceOf(
      TaskNotFoundError,
    );
  });

  it('does not overwrite a concurrent worker cancellation', async () => {
    const { repo, service } = makeService();
    const task = await service.createTask('a');
    const set = repo.setStatus.bind(repo);
    repo.setStatus = async (...args) => {
      repo.rows.set(task.id, { ...task, status: 'canceled' });
      return set(...args);
    };
    await expect(service.transitionTask(task.id, 'in_progress')).rejects.toBeInstanceOf(
      TaskChangedError,
    );
    expect(repo.rows.get(task.id)?.status).toBe('canceled');
  });

  it('surfaces a row that vanished between read and write as not-found', async () => {
    const { repo, service } = makeService();
    const created = await service.createTask('a');
    const stealthyDelete = repo.setStatus.bind(repo);
    repo.setStatus = async (id, status, updatedAtMs, expected) => {
      repo.rows.delete(created.id);
      return stealthyDelete(id, status, updatedAtMs, expected);
    };
    await expect(service.transitionTask(created.id, 'in_progress')).rejects.toBeInstanceOf(
      TaskNotFoundError,
    );
  });
});

describe('cancelStaleTasks', () => {
  it('cancels only pending tasks older than the window', async () => {
    const { repo, service } = makeService(100_000);
    const stale = await service.createTask('stale'); // created at 100_000
    const started = await service.createTask('started'); // 100_001
    await service.transitionTask(started.id, 'in_progress');
    // The ticking clock now reads 100_003, so a 2ms window makes the cutoff
    // 100_001: strictly-before catches `stale` (100_000) but not `started`
    // (100_001, and no longer pending anyway).
    const canceled = await service.cancelStaleTasks(2);
    expect(canceled).toBe(1);
    expect(repo.rows.get(stale.id)?.status).toBe('canceled');
    expect(repo.rows.get(started.id)?.status).toBe('in_progress');
  });

  it('propagates a non-positive window as a RangeError (config bug)', async () => {
    const { service } = makeService();
    await expect(service.cancelStaleTasks(0)).rejects.toBeInstanceOf(RangeError);
  });

  const STATUS_CASES: TaskStatus[] = ['done', 'canceled'];
  it.each(STATUS_CASES)('never resurrects a %s task', async (terminal) => {
    const { repo, service } = makeService();
    const task = await service.createTask('t');
    repo.rows.set(task.id, { ...task, status: terminal, createdAtMs: 0 });
    await expect(service.cancelStaleTasks(1)).resolves.toBe(0);
    expect(repo.rows.get(task.id)?.status).toBe(terminal);
  });
});
