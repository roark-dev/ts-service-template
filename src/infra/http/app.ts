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
import express, {
  type Express,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import { z, ZodError } from 'zod';
import { TaskNotFoundError, type TaskService } from '../../app/task-service.js';
import { InvalidTitleError, InvalidTransitionError } from '../../domain/errors.js';
import { TASK_STATUSES } from '../../domain/task.js';
import type { Logger } from '../../shared/logger.js';

const CreateTaskBody = z.strictObject({ title: z.string() });
const TransitionBody = z.strictObject({ to: z.enum(TASK_STATUSES) });
const IdParam = z.uuid();

/**
 * Adapt an async handler to Express's void-returning signature: rejections are
 * routed to the error middleware, satisfying no-misused-promises without
 * relying on framework internals.
 */
function asyncRoute(fn: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return (req, res, next) => {
    fn(req, res).catch((err: unknown) => {
      next(err);
    });
  };
}

export function buildApp(deps: { tasks: TaskService; logger: Logger }): Express {
  const { tasks, logger } = deps;
  const app = express();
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

  // The ONE error → status mapping. Express recognizes an error handler by its
  // 4-parameter signature, so `_next` must stay even though it is unused.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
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
    // Anything else is a bug: log it with the stack, return an opaque 500 —
    // never leak internals to the client.
    logger.error({ err }, 'unhandled request error');
    res.status(500).json({ error: 'internal' });
  });

  return app;
}
