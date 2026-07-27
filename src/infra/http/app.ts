/**
 * The Express app factory: HTTP shapes in, HTTP shapes out. Every request body
 * and path parameter is Zod-validated AT THE EDGE (strict schemas — unknown
 * fields are rejected, not silently dropped), and typed domain/app errors are
 * mapped to status codes in ONE error handler — route handlers never build
 * error responses inline.
 *
 * Built as a factory over injected dependencies so supertest can exercise the
 * full HTTP surface against fakes; the wiring shell (src/api/index.ts) is the
 * only place the real service is plugged in.
 */
import { randomUUID } from 'node:crypto';
import express, {
  type Express,
  type NextFunction,
  type Request as ExpressRequest,
  type RequestHandler,
  type Response,
} from 'express';
import { z, ZodError } from 'zod';
import { TaskNotFoundError, type TaskService } from '../../app/task-service.js';
import { InvalidTitleError, InvalidTransitionError } from '../../domain/errors.js';
import { TASK_STATUSES } from '../../domain/task.js';
import type { Logger } from '../../shared/logger.js';

// Per-request context populated by the requestContext middleware below (which
// MUST be the first middleware registered). Declared present, not optional, so
// routes and the error handler use `req.log`/`req.id` without a guard. Augment
// express-serve-static-core — where the Request interface actually lives — so
// no `namespace` is introduced (avoids the eslint no-namespace rule).
declare module 'express-serve-static-core' {
  interface Request {
    /** Correlation id: the inbound `x-request-id`, or a fresh UUID. */
    id: string;
    /** Logger bound to this request's id — use it in handlers, not the base logger. */
    log: Logger;
  }
}

const CreateTaskBody = z.strictObject({ title: z.string() });
const TransitionBody = z.strictObject({ to: z.enum(TASK_STATUSES) });
const IdParam = z.uuid();

/**
 * Adapt an async handler to Express's void-returning signature: rejections are
 * routed to the error middleware, satisfying no-misused-promises without
 * relying on framework internals.
 */
function asyncRoute(fn: (req: ExpressRequest, res: Response) => Promise<void>): RequestHandler {
  return (req, res, next) => {
    fn(req, res).catch((err: unknown) => {
      next(err);
    });
  };
}

/**
 * Assigns a correlation id (honoring an inbound `x-request-id` from a proxy,
 * else minting one), echoes it back in the response header, binds a per-request
 * child logger to `req.log`, and emits ONE structured access-log line when the
 * response finishes — carrying method, path, status, and monotonic duration.
 * hrtime (not the wall clock) is used for duration: it can't skew on an NTP
 * step and needs no injected Clock.
 */
function requestContext(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const id = req.get('x-request-id') ?? randomUUID();
    req.id = id;
    req.log = logger.child({ reqId: id });
    res.setHeader('x-request-id', id);
    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      // Path WITHOUT the query string: query params are a classic token/PII
      // leak channel into log pipelines.
      const q = req.originalUrl.indexOf('?');
      const path = q === -1 ? req.originalUrl : req.originalUrl.slice(0, q);
      req.log.info(
        { method: req.method, path, status: res.statusCode, durationMs },
        'request completed',
      );
    });
    next();
  };
}

export function buildApp(deps: { tasks: TaskService; logger: Logger }): Express {
  const { tasks, logger } = deps;
  const app = express();
  // Never advertise the framework: X-Powered-By is an attacker-facing
  // fingerprint with zero upside.
  app.disable('x-powered-by');
  // Context first, BEFORE the body parser: a malformed-JSON 400 is still
  // access-logged and still carries a request id.
  app.use(requestContext(logger));
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.post(
    '/tasks',
    asyncRoute(async (req, res) => {
      const body = CreateTaskBody.parse(req.body);
      const task = await tasks.createTask(body.title);
      res.status(201).json(task);
    }),
  );

  app.get(
    '/tasks',
    asyncRoute(async (_req, res) => {
      res.json(await tasks.listTasks());
    }),
  );

  app.get(
    '/tasks/:id',
    asyncRoute(async (req, res) => {
      res.json(await tasks.getTask(IdParam.parse(req.params['id'])));
    }),
  );

  app.post(
    '/tasks/:id/transition',
    asyncRoute(async (req, res) => {
      const id = IdParam.parse(req.params['id']);
      const body = TransitionBody.parse(req.body);
      res.json(await tasks.transitionTask(id, body.to));
    }),
  );

  // JSON 404 for unmatched routes: the framework's HTML "Cannot GET /x" page
  // has no place in a JSON API. Registered after every route, before the error
  // handler.
  app.use((req, res) => {
    res.status(404).json({ error: 'not_found', path: req.path });
  });

  // The ONE error → status mapping. Express recognizes an error handler by its
  // 4-parameter signature, so `_next` must stay even though it is unused.
  app.use((err: unknown, req: ExpressRequest, res: Response, _next: NextFunction): void => {
    if (err instanceof ZodError) {
      res.status(400).json({ error: 'invalid_request', issues: z.flattenError(err) });
      return;
    }
    if (err instanceof SyntaxError) {
      // express.json() throws SyntaxError on a malformed body.
      res.status(400).json({ error: 'malformed_json' });
      return;
    }
    if (err instanceof InvalidTitleError) {
      res.status(400).json({ error: 'invalid_title', message: err.message });
      return;
    }
    if (err instanceof TaskNotFoundError) {
      res.status(404).json({ error: 'task_not_found', id: err.id });
      return;
    }
    if (err instanceof InvalidTransitionError) {
      res.status(409).json({ error: 'invalid_transition', from: err.from, to: err.to });
      return;
    }
    // Anything else is a bug: log it (with the request id via req.log) and the
    // stack, return an opaque 500 — never leak internals to the client.
    req.log.error({ err }, 'unhandled request error');
    res.status(500).json({ error: 'internal' });
  });

  return app;
}
