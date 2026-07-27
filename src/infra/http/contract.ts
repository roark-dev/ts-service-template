/**
 * The wire contract (see CONTEXT.md): everything a client can observe at the
 * HTTP edge, declared as schemas — request bodies, query parameters, response
 * shapes, and the error registry. The domain model is never the wire format:
 * a shape crosses the edge only by being declared here, and a response that
 * fails its schema is a bug (ResponseContractViolation → opaque 500), never a
 * client error.
 *
 * app.ts consumes this module; resource #2 copies this pattern (its own
 * schemas + registry entries) rather than growing an instanceof chain.
 */
import type { Response } from 'express';
import { isHttpError } from 'http-errors';
import { z } from 'zod';
import { TaskNotFoundError } from '../../app/task-service.js';
import { InvalidTitleError, InvalidTransitionError } from '../../domain/errors.js';
import { TASK_STATUSES } from '../../domain/task.js';

/**
 * The list cap is edge policy and lives here, not in the use-case module:
 * TaskService.listTasks receives it as a value (the same pattern as time via
 * Clock). ListQuery enforces the bound — the service trusts its caller.
 */
export const MAX_LIST_LIMIT = 100;

// --- Ingress: request schemas. Strict everywhere — unknown fields and
// unknown query params are rejected, not silently dropped.

export const CreateTaskBody = z.strictObject({ title: z.string() });
export const TransitionBody = z.strictObject({ to: z.enum(TASK_STATUSES) });
export const IdParam = z.uuid();
export const ListQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(MAX_LIST_LIMIT),
});

// --- Egress: response schemas. Parsing on the way out both validates and
// PROJECTS — z.object strips undeclared keys, so a field reaches the wire
// only by being declared here.

export const TaskWire = z.object({
  id: z.uuid(),
  title: z.string(),
  status: z.enum(TASK_STATUSES),
  createdAtMs: z.number(),
  updatedAtMs: z.number(),
});
/** Oldest first (created_at, then id — see infra/db/task-repo.ts `list`). */
export const TaskListWire = z.array(TaskWire).max(MAX_LIST_LIMIT);
export const HealthWire = z.strictObject({ status: z.literal('ok') });
export const NotFoundWire = z.strictObject({ error: z.literal('not_found'), path: z.string() });

/**
 * A response failed its own wire schema. Deliberately ABSENT from the error
 * registry: it must surface as a logged, opaque 500 — the contract being
 * broken is our bug, and mapping it (e.g. to ZodError's 400) would blame the
 * client for it.
 */
export class ResponseContractViolation extends Error {
  constructor(readonly issues: z.core.$ZodIssue[]) {
    super('response failed wire-contract validation');
    this.name = 'ResponseContractViolation';
  }
}

/** Pure egress core, split from `send` so it is testable without a Response. */
export function parseWire<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ResponseContractViolation(parsed.error.issues);
  return parsed.data;
}

/** The ONE egress point: every success response crosses the seam here. */
export function send<S extends z.ZodType>(
  res: Response,
  status: number,
  schema: S,
  value: z.input<S>,
): void {
  res.status(status).json(parseWire(schema, value));
}

// --- The error registry (see CONTEXT.md): the single, exhaustive mapping
// from typed errors to wire responses. contract.test.ts asserts by
// reflection that every exported error class resolves through it — an error
// class without an entry fails the suite, not silently 500s in production.

export interface WireError {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

/** An entry is a matcher: the wire response for `err`, or undefined. */
type ErrorMapping = (err: unknown) => WireError | undefined;

function ofClass<E extends object>(
  ctor: abstract new (...args: never[]) => E,
  toWire: (err: E) => WireError,
): ErrorMapping {
  return (err) => (err instanceof ctor ? toWire(err) : undefined);
}

/**
 * express.json() failures arrive as http-errors: constructed HttpErrors for
 * limits (413 entity.too.large, 415 charset.unsupported) but a DECORATED
 * SyntaxError for malformed JSON — so this entry must duck-type via
 * isHttpError, not instanceof. Statuses pass through faithfully; types get a
 * stable wire slug. Plain SyntaxErrors from elsewhere do NOT match: those are
 * bugs and belong to the 500 fallback.
 */
const BODY_PARSER_SLUGS: Readonly<Record<string, string>> = {
  'entity.parse.failed': 'malformed_json',
  'entity.too.large': 'payload_too_large',
  'charset.unsupported': 'unsupported_charset',
  'encoding.unsupported': 'unsupported_encoding',
};

const httpErrorPassthrough: ErrorMapping = (err) => {
  if (!isHttpError(err)) return undefined;
  // HttpError's `type` comes via an any-typed index signature: bracket access
  // (TS4111) into an `unknown` binding keeps it untrusted until proven string.
  const typeField: unknown = err['type'];
  const type = typeof typeField === 'string' ? typeField : undefined;
  const slug = type === undefined ? undefined : BODY_PARSER_SLUGS[type];
  return { status: err.statusCode, body: { error: slug ?? 'request_failed' } };
};

const ERROR_REGISTRY: readonly ErrorMapping[] = [
  ofClass(z.ZodError, (err) => ({
    status: 400,
    body: { error: 'invalid_request', issues: z.flattenError(err) },
  })),
  ofClass(InvalidTitleError, (err) => ({
    status: 400,
    body: { error: 'invalid_title', message: err.message },
  })),
  ofClass(TaskNotFoundError, (err) => ({
    status: 404,
    body: { error: 'task_not_found', id: err.id },
  })),
  ofClass(InvalidTransitionError, (err) => ({
    status: 409,
    body: { error: 'invalid_transition', from: err.from, to: err.to },
  })),
  httpErrorPassthrough,
];

/** Resolve an error to its wire response; undefined means "our bug" → 500. */
export function resolveWireError(err: unknown): WireError | undefined {
  for (const mapping of ERROR_REGISTRY) {
    const wire = mapping(err);
    if (wire !== undefined) return wire;
  }
  return undefined;
}
