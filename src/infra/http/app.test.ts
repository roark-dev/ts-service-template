/**
 * Full-surface HTTP tests via supertest: routing, edge validation, error →
 * status mapping. The TaskService is a plain in-memory fake — HTTP tests pin
 * the HTTP contract, not the persistence (that's task-repo.test.ts on pglite).
 */
import supertest from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { TaskNotFoundError, type TaskService } from '../../app/task-service.js';
import { InvalidTransitionError } from '../../domain/errors.js';
import { canTransition, normalizeTitle, type Task } from '../../domain/task.js';
import { createLogger } from '../../shared/logger.js';
import { buildApp } from './app.js';

const UUID = '00000000-0000-4000-8000-000000000001';

/** supertest's res.body is `any`; parse out the id instead of touching it raw. */
const idOf = (res: { body: unknown }): string => z.object({ id: z.string() }).parse(res.body).id;

function fakeService(): TaskService & { rows: Map<string, Task> } {
  const rows = new Map<string, Task>();
  let next = 1;
  return {
    rows,
    createTask: async (title) => {
      const task: Task = {
        id: `00000000-0000-4000-8000-${String(next++).padStart(12, '0')}`,
        title: normalizeTitle(title),
        status: 'pending',
        createdAtMs: 1_000 + next,
        updatedAtMs: 1_000 + next,
      };
      rows.set(task.id, task);
      return Promise.resolve(task);
    },
    getTask: async (id) => {
      const task = rows.get(id);
      return task === undefined ? Promise.reject(new TaskNotFoundError(id)) : Promise.resolve(task);
    },
    listTasks: async () => Promise.resolve([...rows.values()]),
    transitionTask: async (id, to) => {
      const task = rows.get(id);
      if (task === undefined) return Promise.reject(new TaskNotFoundError(id));
      if (!canTransition(task.status, to)) {
        return Promise.reject(new InvalidTransitionError(task.status, to));
      }
      const updated: Task = { ...task, status: to };
      rows.set(id, updated);
      return Promise.resolve(updated);
    },
    cancelStaleTasks: async () => Promise.resolve(0),
  };
}

function makeApp(service: TaskService = fakeService()) {
  return supertest(
    buildApp({ tasks: service, logger: createLogger({ level: 'silent', job: 'test' }) }),
  );
}

describe('GET /health', () => {
  it('reports ok', async () => {
    const res = await makeApp().get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('POST /tasks', () => {
  it('creates a task and returns 201', async () => {
    const res = await makeApp().post('/tasks').send({ title: '  ship it  ' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ title: 'ship it', status: 'pending' });
  });

  it('rejects a missing title with 400 and Zod issues', async () => {
    const res = await makeApp().post('/tasks').send({});
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'invalid_request' });
  });

  it('rejects unknown fields (strict schema — no silent dropping)', async () => {
    const res = await makeApp().post('/tasks').send({ title: 'x', priority: 'high' });
    expect(res.status).toBe(400);
  });

  it('maps a domain title rejection to 400', async () => {
    const res = await makeApp().post('/tasks').send({ title: '   ' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'invalid_title' });
  });

  it('rejects malformed JSON with 400, not 500', async () => {
    const res = await makeApp()
      .post('/tasks')
      .set('content-type', 'application/json')
      .send('{"title": ');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'malformed_json' });
  });
});

describe('GET /tasks', () => {
  it('lists created tasks', async () => {
    const app = makeApp();
    await app.post('/tasks').send({ title: 'one' });
    await app.post('/tasks').send({ title: 'two' });
    const res = await app.get('/tasks');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject([{ title: 'one' }, { title: 'two' }]);
  });
});

describe('GET /tasks/:id', () => {
  it('returns the task for a valid id', async () => {
    const app = makeApp();
    const created = await app.post('/tasks').send({ title: 'find me' });
    const res = await app.get(`/tasks/${idOf(created)}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ title: 'find me' });
  });

  it('rejects a non-uuid id with 400 before touching the service', async () => {
    const res = await makeApp().get('/tasks/not-a-uuid');
    expect(res.status).toBe(400);
  });

  it('maps a missing task to 404', async () => {
    const res = await makeApp().get(`/tasks/${UUID}`);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ error: 'task_not_found', id: UUID });
  });
});

describe('POST /tasks/:id/transition', () => {
  it('applies a legal transition', async () => {
    const app = makeApp();
    const created = await app.post('/tasks').send({ title: 'move me' });
    const res = await app.post(`/tasks/${idOf(created)}/transition`).send({ to: 'in_progress' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'in_progress' });
  });

  it('rejects a status outside the enum with 400', async () => {
    const res = await makeApp().post(`/tasks/${UUID}/transition`).send({ to: 'paused' });
    expect(res.status).toBe(400);
  });

  it('maps an illegal transition to 409 with the offending edge', async () => {
    const app = makeApp();
    const created = await app.post('/tasks').send({ title: 'skip ahead' });
    const res = await app.post(`/tasks/${idOf(created)}/transition`).send({ to: 'done' });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'invalid_transition', from: 'pending', to: 'done' });
  });

  it('maps a missing task to 404', async () => {
    const res = await makeApp().post(`/tasks/${UUID}/transition`).send({ to: 'in_progress' });
    expect(res.status).toBe(404);
  });
});

describe('unhandled errors', () => {
  it('returns an opaque 500 without leaking the error message', async () => {
    const broken = fakeService();
    broken.listTasks = async () => Promise.reject(new Error('secret internal detail'));
    const res = await makeApp(broken).get('/tasks');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'internal' });
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });
});
