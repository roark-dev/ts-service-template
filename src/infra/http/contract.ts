/**
 * Express-only response schemas and the shared error registry.
 * tRPC and MCP parse the task schemas in shared/tasks.ts.
 */
import type { Response } from 'express';
import { isHttpError } from 'http-errors';
import { z } from 'zod';
import { TaskChangedError, TaskNotFoundError } from '../../app/task-service.js';
import { InvalidTitleError, InvalidTransitionError } from '../../domain/errors.js';
import {
  AgentUnavailableError,
  InvalidAgentRequestError,
  UnauthenticatedError,
} from './agent-errors.js';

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

/** Validate Express health and fallback responses. */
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

export function resolveTaskError(err: unknown) {
  if (err instanceof InvalidTitleError)
    return { status: 400, body: { error: 'invalid_title', message: err.message } } as const;
  if (err instanceof TaskNotFoundError)
    return { status: 404, body: { error: 'task_not_found', id: err.id } } as const;
  if (err instanceof TaskChangedError)
    return { status: 409, body: { error: 'task_changed', id: err.id } } as const;
  if (err instanceof InvalidTransitionError)
    return {
      status: 409,
      body: { error: 'invalid_transition', from: err.from, to: err.to },
    } as const;
  return undefined;
}

const resolveAgentRunError: ErrorMapping = (err) => {
  if (err instanceof UnauthenticatedError)
    return { status: 401, body: { error: 'unauthenticated' } };
  if (err instanceof InvalidAgentRequestError)
    return { status: 400, body: { error: 'invalid_request', message: err.message } };
  // 503, not 500: a deliberate, expected state (no LLM configured), not our bug.
  if (err instanceof AgentUnavailableError)
    return { status: 503, body: { error: 'agent_unavailable' } };
  return undefined;
};

const ERROR_REGISTRY: readonly ErrorMapping[] = [
  resolveTaskError,
  resolveAgentRunError,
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
