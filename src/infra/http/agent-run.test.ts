/**
 * POST /api/agent/run through the whole Express app. The streamed case runs
 * the real agent on a scripted mock model, so the response is exactly the AI
 * SDK UI message stream a client would read.
 */
import supertest from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createLogger } from '../../shared/logger.js';
import {
  createAgentRuntime,
  type AgentRuntime,
  type AgentRunOptions,
  MAX_MESSAGE_LENGTH,
} from '../agent/index.js';
import { scriptedModel, textTurn } from '../agent/mock-model.testing.js';
import { AGENT_RUN_PATH } from './agent-run.js';
import { buildApp } from './app.js';

const logger = createLogger({ level: 'silent', job: 'test' });
const alice = { id: 'usr_alice', name: 'Alice' };
const notUnderTest = (): never => {
  throw new Error('the tasks are not under test');
};

function app(opts: { user?: typeof alice | null; agent?: AgentRuntime | null } = {}) {
  const user = opts.user === undefined ? alice : opts.user;
  return supertest(
    buildApp({
      auth: {
        getUser: async () => Promise.resolve(user),
        handle: (_req, res) => {
          res.sendStatus(204);
        },
      },
      tasksFor: notUnderTest,
      agent: opts.agent === undefined ? unusedAgent : opts.agent,
      logger,
    }),
  );
}

/** An agent the request must never reach. */
const unusedAgent: AgentRuntime = {
  run: async () => Promise.reject(new Error('the agent should not have been called')),
};

/** The real agent on a scripted model, recording each call it was given. */
interface Call {
  input: Parameters<AgentRuntime['run']>[0];
  options: AgentRunOptions | undefined;
}

function recordingAgent(...deltas: string[]): { agent: AgentRuntime; calls: Call[] } {
  const real = createAgentRuntime({
    model: scriptedModel(textTurn(...deltas)),
    logger,
    tasksFor: notUnderTest,
  });
  const calls: Call[] = [];
  return {
    calls,
    agent: {
      run: async (input, options) => {
        calls.push({ input, options });
        return real.run(input, options);
      },
    },
  };
}

const Chunk = z.looseObject({ type: z.string(), delta: z.string().optional() });

/** The `data:` payloads of an SSE body, in order. */
function sseData(body: string): string[] {
  return body
    .split('\n\n')
    .filter((event) => event.startsWith('data: '))
    .map((event) => event.slice('data: '.length));
}

describe('POST /api/agent/run', () => {
  it('streams the agent reply as an AI SDK UI message stream', async () => {
    const { agent, calls } = recordingAgent('Hello', ', Alice!');
    const res = await app({ agent })
      .post(AGENT_RUN_PATH)
      .send({ conversationId: 'chat-1', message: '  What is left to do?  ' })
      .buffer(true);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
    expect(res.headers['x-vercel-ai-ui-message-stream']).toBe('v1');
    expect(res.headers['cache-control']).toBe('no-store');

    const data = sseData(res.text);
    expect(data.at(-1)).toBe('[DONE]');
    const chunks = data.slice(0, -1).map((d) => Chunk.parse(JSON.parse(d)));
    expect(chunks.map((c) => c.delta ?? '').join('')).toBe('Hello, Alice!');
    expect(chunks.at(-1)?.type).toBe('finish');

    // Across the seam goes plain data only: the session's user id (never the
    // session or the request), the conversation and the trimmed message, plus
    // an abort signal and the request id as transport options.
    const input = { userId: 'usr_alice', conversationId: 'chat-1', message: 'What is left to do?' };
    expect(calls.map((c) => c.input)).toEqual([input]);
    expect(JSON.parse(JSON.stringify(calls[0]?.input))).toEqual(input);
    expect(Object.keys(calls[0]?.options ?? {})).toEqual(['signal', 'requestId']);
    expect(calls[0]?.options?.signal).toBeInstanceOf(AbortSignal);
    expect(calls[0]?.options?.requestId).toBe(res.headers['x-request-id']);
  });

  it('requires a session: 401 before anything else is looked at', async () => {
    await app({ user: null, agent: null })
      .post(AGENT_RUN_PATH)
      .send({})
      .expect(401, { error: 'unauthenticated' });
  });

  it.each([
    ['no body', undefined],
    ['a missing message', { conversationId: 'chat-1' }],
    ['a missing conversation id', { message: 'hi' }],
    ['a conversation id with a slash', { conversationId: 'a/b', message: 'hi' }],
    ['an over-long conversation id', { conversationId: 'x'.repeat(129), message: 'hi' }],
    ['a blank message', { conversationId: 'chat-1', message: '   ' }],
    ['a non-string message', { conversationId: 'chat-1', message: 42 }],
    ['an unknown field', { conversationId: 'chat-1', message: 'hi', userId: 'usr_mallory' }],
    [
      'an over-long message',
      { conversationId: 'chat-1', message: 'x'.repeat(MAX_MESSAGE_LENGTH + 1) },
    ],
  ])('rejects %s with 400 before calling the agent', async (_name, body) => {
    const res = await app().post(AGENT_RUN_PATH).send(body);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'invalid_request' });
  });

  it('answers 503 with a typed error when no LLM is configured', async () => {
    await app({ agent: null })
      .post(AGENT_RUN_PATH)
      .send({ conversationId: 'chat-1', message: 'hi' })
      .expect(503, { error: 'agent_unavailable' });
  });

  it('aborts the model call when the client goes away mid-stream', async () => {
    let signal: AbortSignal | undefined;
    const endless: AgentRuntime = {
      run: async (_input, options) => {
        signal = options?.signal;
        // Starts a reply and never finishes it.
        return Promise.resolve(
          new ReadableStream({
            start: (controller) => {
              controller.enqueue({ type: 'start' });
            },
          }),
        );
      },
    };
    await expect(
      app({ agent: endless })
        .post(AGENT_RUN_PATH)
        .send({ conversationId: 'chat-1', message: 'hi' })
        .timeout(200),
    ).rejects.toThrow(/timeout/i);
    await vi.waitFor(() => {
      expect(signal?.aborted).toBe(true);
    });
  });

  it('turns an agent that fails before streaming into an opaque 500', async () => {
    const res = await app().post(AGENT_RUN_PATH).send({ conversationId: 'chat-1', message: 'hi' });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'internal' });
  });
});
