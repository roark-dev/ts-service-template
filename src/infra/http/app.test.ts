/**
 * Full-surface HTTP tests via supertest: routing, edge validation, error →
 * status mapping. The TaskService is a plain in-memory fake — HTTP tests pin
 * the HTTP contract, not the persistence (that's task-repo.test.ts on pglite).
 */
import pino from 'pino';
import supertest from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { TaskNotFoundError, type TaskService } from '../../app/task-service.js';
import { InvalidTransitionError } from '../../domain/errors.js';
import { canTransition, normalizeTitle, type Task } from '../../domain/task.js';
import { createLogger } from '../../shared/logger.js';
import { buildApp, logOf } from './app.js';

const UUID = '00000000-0000-4000-8000-000000000001';

/** supertest's res.body is `any`; parse out the id instead of touching it raw. */
const idOf = (res: { body: unknown }): string => z.object({ id: z.string() }).parse(res.body).id;

/** JSON.parse yields `any`; validate each captured log line at the edge. */
const LogLine = z.looseObject({
  msg: z.string(),
  reqId: z.string().optional(),
  status: z.number().optional(),
  method: z.string().optional(),
  path: z.string().optional(),
  durationMs: z.number().optional(),
});

/** A real pino logger whose lines are collected in-memory for assertions. */
function capturingLogger(): { logger: pino.Logger; lines: z.infer<typeof LogLine>[] } {
  const lines: z.infer<typeof LogLine>[] = [];
  const logger = pino(
    { level: 'info', base: {} },
    {
      write: (s: string) => {
        lines.push(LogLine.parse(JSON.parse(s)));
      },
    },
  );
  return { logger, lines };
}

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
    listTasks: async (limit) => Promise.resolve([...rows.values()].slice(0, limit)),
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

  it('rejects an oversized body with 413, not 500', async () => {
    // express.json()'s default limit is 100kb; its entity.too.large failure
    // must reach the client as 413 via the error registry.
    const res = await makeApp()
      .post('/tasks')
      .send({ title: 'x'.repeat(150_000) });
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'payload_too_large' });
  });

  it('rejects an unsupported charset with 415, not 500', async () => {
    // body-parser accepts any utf-* charset; only non-utf ones hit
    // charset.unsupported.
    const res = await makeApp()
      .post('/tasks')
      .set('content-type', 'application/json; charset=iso-8859-1')
      .send('{"title":"x"}');
    expect(res.status).toBe(415);
    expect(res.body).toEqual({ error: 'unsupported_charset' });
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

  it('truncates to ?limit', async () => {
    const app = makeApp();
    await app.post('/tasks').send({ title: 'one' });
    await app.post('/tasks').send({ title: 'two' });
    const res = await app.get('/tasks?limit=1');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject([{ title: 'one' }]);
  });

  it.each(['0', '101', 'abc'])('rejects limit=%s with 400', async (bad) => {
    const res = await makeApp().get(`/tasks?limit=${bad}`);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'invalid_request' });
  });

  it('rejects unknown query params (strict schema — same rule as bodies)', async () => {
    const res = await makeApp().get('/tasks?foo=1');
    expect(res.status).toBe(400);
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

  it('maps a wire-contract violation to a logged, opaque 500 — never a client 4xx', async () => {
    const { logger, lines } = capturingLogger();
    const broken = fakeService();
    const malformed: Task = {
      id: 'not-a-uuid',
      title: 'x',
      status: 'pending',
      createdAtMs: 1,
      updatedAtMs: 1,
    };
    broken.getTask = async () => Promise.resolve(malformed);
    const res = await supertest(buildApp({ tasks: broken, logger })).get(`/tasks/${UUID}`);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'internal' });
    await new Promise((resolve) => setImmediate(resolve));
    expect(lines.some((l) => l.msg === 'unhandled request error')).toBe(true);
  });
});

describe('hardening defaults', () => {
  it('does not advertise the framework (x-powered-by disabled)', async () => {
    const res = await makeApp().get('/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('returns JSON for an unmatched route, not the framework HTML page', async () => {
    const res = await makeApp().get('/definitely-not-a-route');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'not_found', path: '/definitely-not-a-route' });
  });

  it('access-logs the path without the query string (tokens stay out of logs)', async () => {
    const { logger, lines } = capturingLogger();
    await supertest(buildApp({ tasks: fakeService(), logger })).get('/health?token=hunter2');
    await new Promise((resolve) => setImmediate(resolve));

    const completed = lines.find((l) => l.msg === 'request completed');
    expect(completed?.path).toBe('/health');
    expect(JSON.stringify(lines)).not.toContain('hunter2');
  });
});

describe('logOf', () => {
  it('prefers the request-bound child logger and degrades to the base logger', () => {
    const base = createLogger({ level: 'silent', job: 'test' });
    const child = base.child({ reqId: 'x' });
    expect(logOf({ log: child }, base)).toBe(child);
    expect(logOf({}, base)).toBe(base);
  });
});

describe('request context and access logging', () => {
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  it('mints an x-request-id when the caller sends none', async () => {
    const res = await makeApp().get('/health');
    expect(res.headers['x-request-id']).toMatch(UUID_RE);
  });

  it('echoes an inbound x-request-id (proxy correlation)', async () => {
    const res = await makeApp().get('/health').set('x-request-id', 'trace-abc-123');
    expect(res.headers['x-request-id']).toBe('trace-abc-123');
  });

  it('emits one access-log line on completion, carrying method, status, and the request id', async () => {
    const { logger, lines } = capturingLogger();
    const res = await supertest(buildApp({ tasks: fakeService(), logger })).get('/health');
    // The server's 'finish' fires as the response flushes; yield once so the
    // listener has run before we assert.
    await new Promise((resolve) => setImmediate(resolve));

    const completed = lines.find((l) => l.msg === 'request completed');
    expect(completed).toBeDefined();
    expect(completed?.method).toBe('GET');
    expect(completed?.status).toBe(200);
    expect(completed?.durationMs).toBeGreaterThanOrEqual(0);
    expect(completed?.reqId).toBe(res.headers['x-request-id']);
  });

  it('binds the request id onto the 500 error log', async () => {
    const { logger, lines } = capturingLogger();
    const broken = fakeService();
    broken.listTasks = async () => Promise.reject(new Error('boom'));
    const res = await supertest(buildApp({ tasks: broken, logger })).get('/tasks');
    await new Promise((resolve) => setImmediate(resolve));

    const errorLine = lines.find((l) => l.msg === 'unhandled request error');
    expect(errorLine?.reqId).toBe(res.headers['x-request-id']);
  });
});
