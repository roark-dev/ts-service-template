import { randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { createExpressMiddleware } from '@trpc/server/adapters/express';
import express, {
  type Express,
  type NextFunction,
  type Request as ExpressRequest,
  type RequestHandler,
  type Response,
} from 'express';
import type { TaskService } from '../../app/task-service.js';
import type { Logger } from '../../shared/logger.js';
import type { AgentRuntime } from '../agent/index.js';
import { AGENT_RUN_PATH, agentRunHandler } from './agent-run.js';
import { HealthWire, NotFoundWire, resolveWireError, send } from './contract.js';
import { router } from './router.js';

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

export interface AuthAdapter {
  handle: RequestHandler;
  getUser(headers: IncomingHttpHeaders): Promise<{ id: string; name: string } | null>;
}

export function buildApp(deps: {
  tasksFor: (owner: string) => TaskService;
  auth: AuthAdapter;
  /** The agent; null when no LLM is configured (its route answers 503). */
  agent: AgentRuntime | null;
  logger: Logger;
}): Express {
  const { tasksFor, auth, agent, logger } = deps;
  const app = express();
  // Never advertise the framework: X-Powered-By is an attacker-facing
  // fingerprint with zero upside.
  app.disable('x-powered-by');
  // Context first, BEFORE the body parser: a malformed-JSON 400 is still
  // access-logged and still carries a request id.
  app.use(requestContext(logger));
  // Better Auth reads the original request stream.
  app.all('/api/auth/*path', auth.handle);
  app.use(express.json());

  app.get('/health', (_req, res) => {
    send(res, 200, HealthWire, { status: 'ok' });
  });

  app.post(
    AGENT_RUN_PATH,
    agentRunHandler({ getUser: async (headers) => auth.getUser(headers), agent }),
  );

  app.use(
    '/trpc',
    createExpressMiddleware({
      router,
      createContext: async ({ req, res }) => {
        res.setHeader('Cache-Control', 'private, no-store');
        return { user: await auth.getUser(req.headers), tasksFor };
      },
      onError({ req, error }) {
        if (error.code === 'INTERNAL_SERVER_ERROR')
          logOf(req, logger).error({ err: error }, 'unhandled request error');
      },
    }),
  );

  // JSON 404 for unmatched routes: the framework's HTML "Cannot GET /x" page
  // has no place in a JSON API. Registered after every route, before the error
  // handler.
  app.use((req, res) => {
    send(res, 404, NotFoundWire, { error: 'not_found', path: req.path });
  });

  // Handle Express errors before tRPC runs, including malformed JSON. Express recognizes an error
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
