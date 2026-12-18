/**
 * The wire contract's own test surface — no Express boot, no supertest.
 * Pins the two properties the contract module exists to provide:
 *
 * 1. COMPLETENESS: every typed error class exported by domain/errors.ts,
 *    app/task-service.ts and http/agent-errors.ts resolves through the error
 *    registry to a non-500 response. Found by reflection, not a hand list — a new error class added
 *    tomorrow fails here until it gets a registry entry (ADR-0003 house
 *    style: the self-test is the registry of what is enforced).
 * 2. EGRESS SAFETY: a response that fails its wire schema surfaces as
 *    ResponseContractViolation — which is deliberately ABSENT from the
 *    registry, so a contract bug becomes an opaque, logged 500 and never a
 *    client-blamed 4xx.
 */
import createError from 'http-errors';
import { describe, expect, it } from 'vitest';
import * as taskServiceModule from '../../app/task-service.js';
import * as domainErrorsModule from '../../domain/errors.js';
import { ListQuery, MAX_LIST_LIMIT, TaskWire } from '../../shared/tasks.js';
import * as agentErrorsModule from './agent-errors.js';
import { parseWire, resolveWireError, ResponseContractViolation } from './contract.js';

const ID = 'tsk_00000000-0000-4000-8000-000000000001';

const wireTask = {
  id: ID,
  title: 'ship it',
  status: 'pending',
  createdAtMs: 1_000,
  updatedAtMs: 1_000,
};

// All typed error constructors in this codebase take string args only; extra
// args are ignored, so three placeholder strings instantiate any of them.
type ErrorClass = new (...args: string[]) => Error;

function isErrorClass(v: unknown): v is ErrorClass {
  if (typeof v !== 'function') return false;
  const proto: unknown = (v as { prototype: unknown }).prototype;
  return proto instanceof Error;
}

// Widen to unknown[] so the guard can narrow: a filter guard only applies
// when its target type is a subtype of the element type, which a union of
// concrete module exports is not.
const MODULE_EXPORTS: unknown[] = [
  ...Object.values(domainErrorsModule),
  ...Object.values(taskServiceModule),
  ...Object.values(agentErrorsModule),
];

// Typed errors resolve to a client error (4xx) unless their 5xx status is a
// deliberate, documented state: 503 = the agent has no LLM configured.
const DELIBERATE_5XX: ReadonlySet<number> = new Set([503]);
const TYPED_ERROR_CLASSES = MODULE_EXPORTS.filter(isErrorClass);

describe('error registry completeness', () => {
  it('the reflection actually finds the typed error classes', () => {
    const names = TYPED_ERROR_CLASSES.map((c) => c.name);
    expect(names).toContain('InvalidTitleError');
    expect(names).toContain('InvalidTransitionError');
    expect(names).toContain('TaskNotFoundError');
    expect(names).toContain('AgentUnavailableError');
  });

  it.each(TYPED_ERROR_CLASSES.map((c) => [c.name, c] as const))(
    '%s resolves to a non-500 wire response',
    (_name, Ctor) => {
      const wire = resolveWireError(new Ctor('x', 'x', 'x'));
      expect(wire).toBeDefined();
      const status = wire?.status ?? 500;
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status < 500 || DELIBERATE_5XX.has(status)).toBe(true);
    },
  );
});

describe('body-parser failures map faithfully (no more 500s for 413/415)', () => {
  it('maps entity.too.large to 413 payload_too_large', () => {
    const err = createError(413, 'request entity too large', { type: 'entity.too.large' });
    expect(resolveWireError(err)).toEqual({ status: 413, body: { error: 'payload_too_large' } });
  });

  it('maps charset.unsupported to 415 unsupported_charset', () => {
    const err = createError(415, 'unsupported charset', { type: 'charset.unsupported' });
    expect(resolveWireError(err)).toEqual({ status: 415, body: { error: 'unsupported_charset' } });
  });

  it('maps a DECORATED SyntaxError (malformed JSON) to 400 malformed_json', () => {
    // body-parser does not construct an HttpError for parse failures — it
    // decorates the original SyntaxError via createError(400, err, {type}).
    const err = createError(400, new SyntaxError('Unexpected end of JSON input'), {
      type: 'entity.parse.failed',
    });
    expect(resolveWireError(err)).toEqual({ status: 400, body: { error: 'malformed_json' } });
  });

  it('passes an unrecognized http-error through with its status and a generic slug', () => {
    expect(resolveWireError(createError(431))).toEqual({
      status: 431,
      body: { error: 'request_failed' },
    });
  });

  it('does NOT match a plain SyntaxError from elsewhere in the stack', () => {
    // The old instanceof SyntaxError branch swallowed these as client errors;
    // they are bugs and must fall through to the opaque 500.
    expect(resolveWireError(new SyntaxError('not from body-parser'))).toBeUndefined();
  });
});

describe('egress: parseWire', () => {
  it('accepts a conforming value unchanged', () => {
    expect(parseWire(TaskWire, wireTask)).toEqual(wireTask);
  });

  it('strips undeclared fields — a new domain field cannot leak to the wire', () => {
    const leaky = { ...wireTask, internalNote: 'secret' };
    expect(parseWire(TaskWire, leaky)).not.toHaveProperty('internalNote');
  });

  it('throws ResponseContractViolation on a non-conforming value', () => {
    expect(() => parseWire(TaskWire, { id: 'not-a-uuid' })).toThrow(ResponseContractViolation);
  });

  it('a violation has no registry entry — it falls through to the opaque 500', () => {
    let thrown: unknown;
    try {
      parseWire(TaskWire, { id: 'not-a-uuid' });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(ResponseContractViolation);
    expect(resolveWireError(thrown)).toBeUndefined();
  });
});

describe('ListQuery', () => {
  it('defaults limit to MAX_LIST_LIMIT when absent', () => {
    expect(ListQuery.parse({})).toEqual({ limit: MAX_LIST_LIMIT });
  });

  it('accepts only JSON numbers', () => {
    expect(ListQuery.parse({ limit: 5 })).toEqual({ limit: 5 });
    expect(ListQuery.safeParse({ limit: '5' }).success).toBe(false);
  });

  it.each([[0], [MAX_LIST_LIMIT + 1], ['abc'], [1.5], [-1]])('rejects limit=%s', (bad) => {
    expect(ListQuery.safeParse({ limit: bad }).success).toBe(false);
  });

  it('rejects unknown query params (strict edge — same rule as bodies)', () => {
    expect(ListQuery.safeParse({ limit: 5, foo: 'bar' }).success).toBe(false);
  });
});
