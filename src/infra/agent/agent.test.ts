/**
 * The agent end to end, minus the network: a scripted MockLanguageModelV4
 * stands in for OpenRouter and records what Mastra sent it. Memory runs on
 * Mastra's real PostgresStore over pglite.
 */
import { createTool } from '@mastra/core/tools';
import { Memory } from '@mastra/memory';
import { APICallError, type UIMessageChunk } from 'ai';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createLogger } from '../../shared/logger.js';
import { capturingLogger } from '../../shared/logger.testing.js';
import { createAgentStore } from '../db/agent-store.js';
import { servePgPool, type TestPool } from '../db/pglite-pool.testing.js';
import { createMigratedTestDb, type TestDb } from '../db/pglite.testing.js';
import {
  AGENT_INSTRUCTIONS,
  createAgent,
  createAgentRuntime,
  createAgentRuntimeFromConfig,
  openRouterModel,
  threadIdFor,
  type AgentDeps,
} from './agent.js';
import {
  failingMidStreamModel,
  failingModel,
  scriptedModel,
  textTurn,
  toolCallTurn,
} from './mock-model.testing.js';
import { AgentRequest } from './runtime.js';

const silent = createLogger({ level: 'silent', job: 'test' });

/** The task use cases, for tests that never call a tool. */
const tasksFor = (): never => {
  throw new Error('the tasks are not under test');
};

type Deps = Omit<AgentDeps, 'tasksFor' | 'logger'> & Partial<Pick<AgentDeps, 'logger'>>;

async function collect(stream: ReadableStream<UIMessageChunk>): Promise<UIMessageChunk[]> {
  const chunks: UIMessageChunk[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

const textOf = (chunks: UIMessageChunk[]): string =>
  chunks.map((c) => (c.type === 'text-delta' ? c.delta : '')).join('');

function turn(overrides: Partial<AgentRequest> = {}): AgentRequest {
  return { userId: 'usr_alice', conversationId: 'chat-1', message: 'Hi!', ...overrides };
}

const runtime = (deps: Deps) => createAgentRuntime({ logger: silent, tasksFor, ...deps });

async function reply(deps: Deps, t: AgentRequest = turn()): Promise<UIMessageChunk[]> {
  return collect(await runtime(deps).run(t));
}

/** Every message text the model was sent on its `call`-th request. */
function promptTexts(model: ReturnType<typeof scriptedModel>, call: number): string[] {
  return (model.doStreamCalls[call]?.prompt ?? []).flatMap((m) =>
    typeof m.content === 'string'
      ? [m.content]
      : m.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the agent', () => {
  it('streams the reply as AI SDK UI message chunks', async () => {
    const chunks = await reply({ model: scriptedModel(textTurn('Hello, ', 'there!')) });
    expect(textOf(chunks)).toBe('Hello, there!');
    expect(chunks.at(0)?.type).toBe('start');
    expect(chunks.at(-1)?.type).toBe('finish');
  });

  it('sends the system prompt first, then the user message', async () => {
    const model = scriptedModel(textTurn('ok'));
    await reply({ model }, turn({ message: 'What is left to do?' }));
    expect(model.doStreamCalls[0]?.prompt[0]).toEqual({
      role: 'system',
      content: AGENT_INSTRUCTIONS,
    });
    expect(promptTexts(model, 0).at(-1)).toBe('What is left to do?');
  });

  it('passes provider options (reasoning, caching) through to the model', async () => {
    const model = scriptedModel(textTurn('ok'));
    const providerOptions = { openrouter: { reasoning: { effort: 'high' } } };
    await reply({ model, providerOptions });
    expect(model.doStreamCalls[0]?.providerOptions).toMatchObject(providerOptions);
  });

  it('logs a failed model call through our logger and streams only a generic error', async () => {
    const { logger, lines } = capturingLogger();
    const consoleError = vi.spyOn(console, 'error');
    const chunks = await reply({
      model: failingModel(new Error('upstream said sk-or-secret')),
      logger,
    });
    expect(chunks).toContainEqual({ type: 'error', errorText: 'The agent could not reply.' });
    expect(JSON.stringify(chunks)).not.toContain('sk-or-secret');
    expect(lines.some((l) => l.level === 50 && l.msg === 'agent stream failed')).toBe(true);
    // Mastra's own error line reaches pino, not the console.
    expect(lines).toContainEqual(
      expect.objectContaining({ component: 'mastra', msg: 'Error in agent stream' }),
    );
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('never logs the conversation, headers or body an API error carries', async () => {
    const { logger, lines } = capturingLogger('debug');
    const SECRET = 'SENTINEL-conversation-text';
    const error = new APICallError({
      message: 'Bad Gateway',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      requestBodyValues: { messages: [{ role: 'user', content: SECRET }] },
      statusCode: 502,
      responseHeaders: { 'x-secret': SECRET },
      responseBody: SECRET,
    });
    await reply({ model: failingModel(error), logger });
    expect(lines.length).toBeGreaterThan(0);
    expect(JSON.stringify(lines)).not.toContain(SECRET);
    expect(lines).toContainEqual(
      expect.objectContaining({
        msg: 'agent stream failed',
        error: {
          name: 'AI_APICallError',
          message: 'Bad Gateway',
          statusCode: 502,
          url: 'https://openrouter.ai/api/v1/chat/completions',
        },
      }),
    );
  });

  it('logs a failure with the request id, the user and the conversation', async () => {
    const { logger, lines } = capturingLogger();
    const agent = runtime({ model: failingModel(new Error('boom')), logger });
    await collect(await agent.run(turn(), { requestId: 'req-1' }));
    expect(lines).toContainEqual(
      expect.objectContaining({
        msg: 'agent stream failed',
        reqId: 'req-1',
        userId: 'usr_alice',
        conversationId: 'chat-1',
        error: { message: 'Error: boom' },
      }),
    );
  });

  it('calls the model once when it fails mid-stream: no retry, no duplicated text', async () => {
    const overloaded = new APICallError({
      message: 'Service Unavailable',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      requestBodyValues: {},
      statusCode: 503,
      isRetryable: true,
    });
    const model = failingMidStreamModel('par', overloaded);
    const chunks = await reply({ model });
    expect(model.doStreamCalls).toHaveLength(1);
    expect(textOf(chunks)).toBe('par');
  });
});

describe('the AgentRuntime seam', () => {
  it('takes plain, serializable input and validates it at the seam', async () => {
    const input = turn();
    expect(JSON.parse(JSON.stringify(input))).toEqual(input);
    const agent = runtime({ model: scriptedModel() });
    await expect(agent.run({ ...input, conversationId: 'a/b' })).rejects.toThrow(/conversation id/);
    await expect(agent.run({ ...input, conversationId: 'x'.repeat(129) })).rejects.toThrow(
      /conversation id/,
    );
    await expect(agent.run({ ...input, message: '  ' })).rejects.toThrow();
  });

  it('streams JSON events back: every chunk survives a round trip through JSON', async () => {
    const chunks = await reply({ model: scriptedModel(textTurn('Hi')) });
    expect(JSON.parse(JSON.stringify(chunks))).toEqual(chunks);
  });

  it('honours an abort signal as a transport option', async () => {
    const model = scriptedModel(textTurn('never sent'));
    const abort = new AbortController();
    abort.abort();
    const stream = await runtime({ model }).run(turn(), { signal: abort.signal });
    expect(textOf(await collect(stream))).toBe('');
  });
});

describe('openRouterModel', () => {
  it("routes the model through Mastra's OpenRouter provider with the explicit key", async () => {
    const config = { apiKey: 'sk-or-explicit', model: 'anthropic/claude-opus-5.5' };
    expect(openRouterModel(config)).toEqual({
      id: 'openrouter/anthropic/claude-opus-5.5',
      apiKey: 'sk-or-explicit',
    });
    // Resolving the model is local: no request is made until the agent runs.
    const resolved = await createAgent({
      model: openRouterModel(config),
      logger: silent,
      tasksFor,
    }).getModel();
    expect(resolved.provider).toMatch(/^openrouter/);
    expect(resolved.modelId).toBe('anthropic/claude-opus-5.5');
  });
});

describe('createAgentRuntimeFromConfig', () => {
  it('is null without an LLM config, and says so once in the log', () => {
    const { logger, lines } = capturingLogger();
    expect(createAgentRuntimeFromConfig(null, { logger, tasksFor })).toBeNull();
    expect(lines).toEqual([
      expect.objectContaining({
        level: 40,
        msg: 'OPENROUTER_API_KEY is not set: the agent is off and its route answers 503',
      }),
    ]);
  });

  it('builds the OpenRouter-backed runtime when the LLM is configured', () => {
    const { logger, lines } = capturingLogger();
    const agent = createAgentRuntimeFromConfig(
      { apiKey: 'sk-or-explicit', model: 'anthropic/claude-opus-5.5' },
      { logger, tasksFor },
    );
    expect(agent).not.toBeNull();
    expect(lines).toEqual([]);
  });

  /** The JSON body of the first request the configured runtime sends OpenRouter. */
  async function firstRequestBody(model: string): Promise<unknown> {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    const agent = createAgentRuntimeFromConfig(
      { apiKey: 'sk-or-explicit', model },
      { logger: silent, tasksFor },
    );
    if (agent === null) throw new Error('expected a runtime');
    await collect(await agent.run(turn()));
    const body = fetchSpy.mock.calls[0]?.[1]?.body;
    if (typeof body !== 'string') throw new Error('expected a JSON request body');
    return JSON.parse(body);
  }

  it('asks OpenRouter to cache the prompt of an Anthropic model', async () => {
    const body = await firstRequestBody('anthropic/claude-opus-5.5');
    expect(body).toMatchObject({
      model: 'anthropic/claude-opus-5.5',
      cache_control: { type: 'ephemeral' },
    });
  });

  it('sends no cache setting for other models, which cache on their own', async () => {
    const body = await firstRequestBody('openai/gpt-6-sol');
    expect(body).toMatchObject({ model: 'openai/gpt-6-sol' });
    expect(body).not.toHaveProperty('cache_control');
  });
});

describe('tools', () => {
  it('see the signed-in user and the conversation through the request context', async () => {
    const seen: unknown[] = [];
    const whereAmI = createTool({
      id: 'where-am-i',
      description: 'Test tool: reports the request context.',
      inputSchema: z.object({}),
      execute: async (_input, { requestContext }) => {
        seen.push(requestContext.all);
        return Promise.resolve({ ok: true });
      },
    });
    const model = scriptedModel(toolCallTurn('whereAmI', {}), textTurn('done'));
    const chunks = await reply({ model, tools: { whereAmI } });

    expect(textOf(chunks)).toBe('done');
    expect(seen).toEqual([{ userId: 'usr_alice', conversationId: 'chat-1' }]);
  });

  it('are the app tools by default: list_tasks', async () => {
    const model = scriptedModel(textTurn('ok'));
    await reply({ model });
    expect((model.doStreamCalls[0]?.tools ?? []).map((t) => t.name)).toEqual(['list_tasks']);
  });
});

describe('memory', () => {
  let testDb: TestDb;
  let served: TestPool;

  beforeAll(async () => {
    testDb = await createMigratedTestDb();
    served = await servePgPool(testDb.client);
  }, 30_000);

  afterAll(async () => {
    await served.close();
    await testDb.close();
  });

  it('derives one thread per (user, conversation)', () => {
    expect(threadIdFor('usr_alice', 'chat-1')).toBe('usr_alice:chat-1');
  });

  it('remembers a conversation per (user, conversation) and never across either', async () => {
    const storage = createAgentStore(served.pool);
    const model = scriptedModel(
      textTurn('Noted: Lisbon.'),
      textTurn('You said Lisbon.'),
      textTurn('Which trip?'),
      textTurn('Which trip?'),
    );
    const agent = runtime({ model, storage });
    const say = async (t: AgentRequest) => collect(await agent.run(t));

    await say(turn({ message: 'We went to Lisbon' }));
    await say(turn({ message: 'Where did we go?' }));
    await say(turn({ conversationId: 'chat-2', message: 'Where did we go?' }));
    await say(turn({ userId: 'usr_mallory', message: 'Where did we go?' }));

    expect(promptTexts(model, 1)).toEqual(
      expect.arrayContaining(['We went to Lisbon', 'Noted: Lisbon.', 'Where did we go?']),
    );
    expect(promptTexts(model, 2)).not.toContain('We went to Lisbon');
    expect(promptTexts(model, 3)).not.toContain('We went to Lisbon');
  });

  it('logs through our logger, like the agent', () => {
    // Mastra hands its logger to the memories it holds; ours must be one.
    const setLogger = vi.spyOn(Memory.prototype, '__setLogger');
    const { logger, lines } = capturingLogger('debug');
    runtime({ model: scriptedModel(), logger, storage: createAgentStore(served.pool) });
    const given = setLogger.mock.lastCall?.[0];
    setLogger.mockRestore();
    given?.warn('memory says hi');
    expect(lines).toContainEqual(
      expect.objectContaining({ msg: 'memory says hi', component: 'mastra' }),
    );
  });

  it('is off without storage: each turn stands alone', async () => {
    const model = scriptedModel(textTurn('one'), textTurn('two'));
    const agent = runtime({ model });
    await collect(await agent.run(turn({ message: 'first' })));
    await collect(await agent.run(turn({ message: 'second' })));
    expect(promptTexts(model, 1)).not.toContain('first');
  });
});
