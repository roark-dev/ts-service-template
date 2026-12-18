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
import { TaskWire } from '../../shared/tasks.js';
import { buildApp, logOf } from './app.js';

const ID = 'tsk_00000000-0000-4000-8000-000000000001';

/** supertest's res.body is `any`; parse out the id instead of touching it raw. */
const idOf = (res: { body: unknown }): string =>
  z.object({ result: z.object({ data: z.object({ id: TaskWire.shape.id }) }) }).parse(res.body)
    .result.data.id;

const user = { id: 'alice', name: 'Alice' };
const auth = {
  getUser: async () => Promise.resolve(user),
  handle: (_req: unknown, res: import('express').Response) => {
    res.sendStatus(204);
  },
};
function makeServer(service: TaskService, logger: pino.Logger) {
  return buildApp({ agent: null, auth, tasksFor: () => service, logger });
}
const input = (data: unknown) => '?input=' + encodeURIComponent(JSON.stringify(data));
const list = '/trpc/tasks.list';
const get = (id: string) => '/trpc/tasks.get' + input({ id });
const transition = '/trpc/tasks.transition';
const create = '/trpc/tasks.create';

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
        id: `tsk_00000000-0000-4000-8000-${String(next++).padStart(12, '0')}`,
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
    listTasks: async (limit, offset = 0) =>
      Promise.resolve([...rows.values()].slice(offset, offset + limit)),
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
  return supertest(makeServer(service, createLogger({ level: 'silent', job: 'test' })));
}

describe('GET /health', () => {
  it('reports ok', async () => {
    const res = await makeApp().get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

it('restricts tasks to signed-in users but allows session discovery and auth', async () => {
  const app = supertest(
    buildApp({
      agent: null,
      auth: { ...auth, getUser: async () => Promise.resolve(null) },
      tasksFor: fakeService,
      logger: createLogger({ level: 'silent', job: 'test' }),
    }),
  );
  await app.get(list + input({})).expect(401);
  await app.get('/trpc/session').expect(200, { result: { data: null } });
  await app.post('/api/auth/sign-in/email').expect(204);
  await app.get('/tasks').expect(404);
});

describe('tasks.create', () => {
  it('creates a task and returns 200', async () => {
    const res = await makeApp().post(create).send({ title: '  ship it  ' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ result: { data: { title: 'ship it', status: 'pending' } } });
  });

  it('rejects a missing title with a typed bad request', async () => {
    const res = await makeApp().post(create).send({});
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: { data: { code: 'BAD_REQUEST' } } });
  });

  it('rejects unknown fields (strict schema — no silent dropping)', async () => {
    const res = await makeApp().post(create).send({ title: 'x', priority: 'high' });
    expect(res.status).toBe(400);
  });

  it('rejects a whitespace-only title before invoking the service', async () => {
    const res = await makeApp().post(create).send({ title: '   ' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: { data: { code: 'BAD_REQUEST' } } });
  });

  it('rejects malformed JSON with 400, not 500', async () => {
    const res = await makeApp()
      .post(create)
      .set('content-type', 'application/json')
      .send('{"title": ');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'malformed_json' });
  });

  it('rejects an oversized body with 413, not 500', async () => {
    // express.json()'s default limit is 100kb; its entity.too.large failure
    // must reach the client as 413 via the error registry.
    const res = await makeApp()
      .post(create)
      .send({ title: 'x'.repeat(150_000) });
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'payload_too_large' });
  });

  it('rejects an unsupported charset with 415, not 500', async () => {
    // body-parser accepts any utf-* charset; only non-utf ones hit
    // charset.unsupported.
    const res = await makeApp()
      .post(create)
      .set('content-type', 'application/json; charset=iso-8859-1')
      .send('{"title":"x"}');
    expect(res.status).toBe(415);
    expect(res.body).toEqual({ error: 'unsupported_charset' });
  });
});

describe('tasks.list', () => {
  it('lists created tasks', async () => {
    const app = makeApp();
    await app.post(create).send({ title: 'one' });
    await app.post(create).send({ title: 'two' });
    const res = await app.get(list + input({}));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ result: { data: [{ title: 'one' }, { title: 'two' }] } });
  });

  it('truncates to the requested limit', async () => {
    const app = makeApp();
    await app.post(create).send({ title: 'one' });
    await app.post(create).send({ title: 'two' });
    const res = await app.get(list + input({ limit: 1 }));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ result: { data: [{ title: 'one' }] } });
  });

  it('accepts an offset for later pages and rejects a negative offset', async () => {
    const app = makeApp();
    await app.post(create).send({ title: 'first' });
    await app.post(create).send({ title: 'second' });
    expect((await app.get(list + input({ offset: 1 }))).body).toMatchObject({
      result: { data: [{ title: 'second' }] },
    });
    await app.get(list + input({ offset: -1 })).expect(400);
  });

  it.each([0, 101, 'abc'])('rejects limit=%s with 400', async (bad) => {
    const res = await makeApp().get(list + input({ limit: bad }));
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: { data: { code: 'BAD_REQUEST' } } });
  });

  it('rejects unknown query params (strict schema — same rule as bodies)', async () => {
    const res = await makeApp().get(list + input({ foo: 1 }));
    expect(res.status).toBe(400);
  });
});

describe('tasks.get', () => {
  it('returns the task for a valid id', async () => {
    const app = makeApp();
    const created = await app.post(create).send({ title: 'find me' });
    const res = await app.get(get(idOf(created)));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ result: { data: { title: 'find me' } } });
  });

  it.each(['not-a-uuid', ID.slice('tsk_'.length), 'usr_' + ID.slice('tsk_'.length)])(
    'rejects id %s with 400 before touching the service',
    async (id) => {
      const res = await makeApp().get(get(id));
      expect(res.status).toBe(400);
    },
  );

  it('maps a missing task to 404', async () => {
    const res = await makeApp().get(get(ID));
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({
      error: { data: { code: 'NOT_FOUND', problem: { error: 'task_not_found', id: ID } } },
    });
  });
});

describe('tasks.transition', () => {
  it('applies a legal transition', async () => {
    const app = makeApp();
    const created = await app.post(create).send({ title: 'move me' });
    const res = await app.post(transition).send({ id: idOf(created), to: 'in_progress' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ result: { data: { status: 'in_progress' } } });
  });

  it('rejects a status outside the enum with 400', async () => {
    const res = await makeApp().post(transition).send({ id: ID, to: 'paused' });
    expect(res.status).toBe(400);
  });

  it('maps an illegal transition to 409 with the offending edge', async () => {
    const app = makeApp();
    const created = await app.post(create).send({ title: 'skip ahead' });
    const res = await app.post(transition).send({ id: idOf(created), to: 'done' });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      error: {
        data: {
          code: 'CONFLICT',
          problem: { error: 'invalid_transition', from: 'pending', to: 'done' },
        },
      },
    });
  });

  it('maps a missing task to 404', async () => {
    const res = await makeApp().post(transition).send({ id: ID, to: 'in_progress' });
    expect(res.status).toBe(404);
  });
});

describe('unhandled errors', () => {
  it('returns an opaque 500 without leaking the error message', async () => {
    const broken = fakeService();
    broken.listTasks = async () => Promise.reject(new Error('secret internal detail'));
    const res = await makeApp(broken).get(list + input({}));
    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({ error: { data: { code: 'INTERNAL_SERVER_ERROR' } } });
    expect(JSON.stringify(res.body)).not.toMatch(/secret|stack/);
  });

  it('maps a wire-contract violation to a logged, opaque 500 — never a client 4xx', async () => {
    const { logger, lines } = capturingLogger();
    const broken = fakeService();
    const malformed: Task = {
      id: 'tsk_not-a-uuid',
      title: 'x',
      status: 'pending',
      createdAtMs: 1,
      updatedAtMs: 1,
    };
    broken.getTask = async () => Promise.resolve(malformed);
    const res = await supertest(makeServer(broken, logger)).get(get(ID));
    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({ error: { data: { code: 'INTERNAL_SERVER_ERROR' } } });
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
    await supertest(makeServer(fakeService(), logger)).get('/health?token=hunter2');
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
    const res = await supertest(makeServer(fakeService(), logger)).get('/health');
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
    const res = await supertest(makeServer(broken, logger)).get(list + input({}));
    await new Promise((resolve) => setImmediate(resolve));

    const errorLine = lines.find((l) => l.msg === 'unhandled request error');
    expect(errorLine?.reqId).toBe(res.headers['x-request-id']);
  });
});

it('also hides failures outside tRPC', async () => {
  const app = buildApp({
    agent: null,
    logger: createLogger({ level: 'silent', job: 'test' }),
    tasksFor: fakeService,
    auth: {
      ...auth,
      handle: () => {
        throw new Error('secret');
      },
    },
  });
  await supertest(app).get('/api/auth/get-session').expect(500, { error: 'internal' });
});
