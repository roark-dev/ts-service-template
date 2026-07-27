/**
 * The Express app factory: HTTP shapes in, HTTP shapes out. The wire contract
 * (contract.ts) declares every shape that crosses the edge — strict request
 * schemas in, egress-parsed response schemas out, one error handler consuming
 * the error registry — so route handlers never build error responses inline
 * and nothing reaches the wire undeclared.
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
import type { TaskService } from '../../app/task-service.js';
import type { Logger } from '../../shared/logger.js';
import {
  CreateTaskBody,
  HealthWire,
  IdParam,
  ListQuery,
  NotFoundWire,
  resolveWireError,
  send,
  TaskListWire,
  TaskWire,
  TransitionBody,
} from './contract.js';

// Per-request child logger bound by the requestContext middleware. OPTIONAL:
// registering the context middleware first is a preference, not a load-bearing
// invariant — a request that somehow bypasses it degrades to the base logger
// in the error handler instead of throwing inside it. Augment
// express-serve-static-core — where the Request interface actually lives — so
// no `namespace` is introduced (avoids the eslint no-namespace rule).
declare module 'express-serve-static-core' {
  interface Request {
    /** Logger bound to this request's correlation id, when the middleware ran. */
    log?: Logger;
  }
}

/**
 * The error handler's logger: the request-bound child when requestContext
 * ran, else the base logger. The fallback is unreachable through buildApp
 * (context is registered first), so it is exported and tested directly —
 * the same trade as requireRow in infra/db/task-repo.ts (ADR-0003: an
 * untestable inline branch is pulled out, never waved through).
 */
export function logOf(req: { log?: Logger }, fallback: Logger): Logger {
  return req.log ?? fallback;
}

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
    const reqLog = logger.child({ reqId: id });
    req.log = reqLog;
    res.setHeader('x-request-id', id);
    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      // Path WITHOUT the query string: query params are a classic token/PII
      // leak channel into log pipelines.
      const q = req.originalUrl.indexOf('?');
      const path = q === -1 ? req.originalUrl : req.originalUrl.slice(0, q);
      reqLog.info(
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
    send(res, 200, HealthWire, { status: 'ok' });
  });

  app.post(
    '/tasks',
    asyncRoute(async (req, res) => {
      const body = CreateTaskBody.parse(req.body);
      send(res, 201, TaskWire, await tasks.createTask(body.title));
    }),
  );

  app.get(
    '/tasks',
    asyncRoute(async (req, res) => {
      const { limit } = ListQuery.parse(req.query);
      send(res, 200, TaskListWire, await tasks.listTasks(limit));
    }),
  );

  app.get(
    '/tasks/:id',
    asyncRoute(async (req, res) => {
      send(res, 200, TaskWire, await tasks.getTask(IdParam.parse(req.params['id'])));
    }),
  );

  app.post(
    '/tasks/:id/transition',
    asyncRoute(async (req, res) => {
      const id = IdParam.parse(req.params['id']);
      const body = TransitionBody.parse(req.body);
      send(res, 200, TaskWire, await tasks.transitionTask(id, body.to));
    }),
  );

  // JSON 404 for unmatched routes: the framework's HTML "Cannot GET /x" page
  // has no place in a JSON API. Registered after every route, before the error
  // handler.
  app.use((req, res) => {
    send(res, 404, NotFoundWire, { error: 'not_found', path: req.path });
  });

  // The ONE error handler: resolve through the error registry (contract.ts),
  // where the whole error → wire mapping lives. Express recognizes an error
  // handler by its 4-parameter signature, so `_next` must stay even though it
  // is unused.
  app.use((err: unknown, req: ExpressRequest, res: Response, _next: NextFunction): void => {
    const wire = resolveWireError(err);
    if (wire !== undefined) {
      res.status(wire.status).json(wire.body);
      return;
    }
    // Anything unregistered is a bug — ResponseContractViolation included:
    // log it (with the request id) and the stack, return an opaque 500 —
    // never leak internals to the client.
    logOf(req, logger).error({ err }, 'unhandled request error');
    res.status(500).json({ error: 'internal' });
  });

  return app;
}
