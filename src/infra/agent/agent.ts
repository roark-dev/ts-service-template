/**
 * The agent on Mastra, and the in-process AgentRuntime around it. Import it
 * through ./index.ts (the seam); see that file for why.
 *
 * Making it yours: rewrite AGENT_INSTRUCTIONS for your product, and add tools
 * in ./tools.ts (it walks through the example tool, list_tasks). The model is
 * any OpenRouter model id (LLM_MODEL), reached with OPENROUTER_API_KEY.
 */
import { toAISdkStream } from '@mastra/ai-sdk';
import { Agent, type AgentExecutionOptions, type ToolsInput } from '@mastra/core/agent';
import type { MastraModelConfig, OpenAICompatibleConfig } from '@mastra/core/llm';
import { Mastra } from '@mastra/core/mastra';
import { RequestContext } from '@mastra/core/request-context';
import { InMemoryStore, type MastraCompositeStore } from '@mastra/core/storage';
import { Memory } from '@mastra/memory';
import { APICallError, type UIMessageChunk } from 'ai';
import type { LlmConfig } from '../../shared/config.js';
import { createMastraLogger } from './mastra-logger.js';
import { AgentRequest, type AgentRuntime } from './runtime.js';
import { type AgentContext, createAgentTools, type AgentToolDeps } from './tools.js';

export const AGENT_INSTRUCTIONS = `You are the assistant in a task tracker. You help the signed-in user
understand their tasks.

Your tools: list_tasks lists the user's tasks with their status. Call it before you answer any
question about the tasks, and answer only from what it returned: never guess at a task it did not
list. You cannot create or change tasks: say so plainly when asked to.

Reply briefly and plainly.`;

/** Provider options sent with every call, e.g. `{ openrouter: { reasoning } }`. */
type ProviderOptions = NonNullable<AgentExecutionOptions['providerOptions']>;

export interface AgentDeps extends AgentToolDeps {
  readonly model: MastraModelConfig;
  /** Conversation memory store. Without one, every turn stands alone. */
  readonly storage?: MastraCompositeStore;
  /** Tools instead of the app's (tests). */
  readonly tools?: ToolsInput;
  readonly providerOptions?: ProviderOptions;
}

/**
 * OpenRouter through Mastra's built-in model router, with the key passed
 * explicitly: Mastra never needs `OPENROUTER_API_KEY` in its environment.
 */
export function openRouterModel(config: LlmConfig): OpenAICompatibleConfig {
  return { id: `openrouter/${config.model}`, apiKey: config.apiKey };
}

export function createAgent(deps: AgentDeps): Agent {
  const logger = createMastraLogger(deps.logger);
  const memory =
    deps.storage === undefined
      ? undefined
      : new Memory({
          storage: deps.storage,
          // History is bounded by a token budget (well inside the model's
          // window). No semantic recall or titles: both would add model calls.
          options: {
            messageHistory: { maxTokens: 32_000 },
            semanticRecall: false,
            generateTitle: false,
          },
        });
  const agent = new Agent({
    id: 'agent',
    name: 'Agent',
    instructions: AGENT_INSTRUCTIONS,
    model: deps.model,
    tools: deps.tools ?? createAgentTools(deps),
    // No retries. Mastra's default error processors wait 3 s, then replay the
    // whole model call on a retryable API error, so a failure mid-stream
    // would send the client the same text again and spend the tokens again.
    errorProcessorDefaults: false,
    ...(memory === undefined ? {} : { memory }),
    ...(deps.providerOptions === undefined
      ? {}
      : { defaultOptions: { providerOptions: deps.providerOptions } }),
  });
  // Registering with a Mastra instance is how Mastra hands its components
  // (the agent and the memories it holds) a logger. Workers are off: nothing
  // here runs evented or scheduled work.
  const mastra = new Mastra({
    agents: { agent },
    ...(memory === undefined ? {} : { memory: { agentMemory: memory } }),
    logger,
    storage: deps.storage ?? new InMemoryStore(),
    workers: false,
  });
  return mastra.getAgent('agent');
}

/**
 * One thread per (user, conversation). The user id comes from the session,
 * so nobody can name another user's thread; Mastra also stores it as the
 * thread's `resourceId`.
 */
export function threadIdFor(userId: string, conversationId: string): string {
  return `${userId}:${conversationId}`;
}

/** What we log of a stream error: never an API call error's request or response. */
function safeErrorFields(err: unknown): object {
  if (APICallError.isInstance(err)) {
    const { name, message, statusCode, url } = err;
    return { name, message, statusCode, url };
  }
  return { message: String(err) };
}

/** The agent in this process, behind the AgentRuntime seam. */
export function createAgentRuntime(deps: AgentDeps): AgentRuntime {
  const agent = createAgent(deps);
  return {
    async run(input, options = {}) {
      // Parsed again at the seam: an out-of-process server will take this
      // input off the wire, and the schema is the contract either way.
      const { userId, conversationId, message } = AgentRequest.parse(input);
      const output = await agent.stream(message, {
        memory: { resource: userId, thread: threadIdFor(userId, conversationId) },
        // One tool call at a time, in the order the model made them: two
        // writes in one step must not race (Mastra's default is 10).
        toolCallConcurrency: 1,
        requestContext: new RequestContext<AgentContext>([
          ['userId', userId],
          ['conversationId', conversationId],
        ]),
        ...(options.signal === undefined ? {} : { abortSignal: options.signal }),
      });
      const stream: ReadableStream<UIMessageChunk> = toAISdkStream(output, {
        from: 'agent',
        version: 'v7',
        // The client sees a fixed message and our logs a safe subset of the
        // error: an API call error also carries the request body (the system
        // prompt and the whole conversation), response headers and body.
        onError: (err) => {
          deps.logger.error(
            { error: safeErrorFields(err), reqId: options.requestId, userId, conversationId },
            'agent stream failed',
          );
          return 'The agent could not reply.';
        },
      });
      return stream;
    },
  };
}

/**
 * The API's wiring in one tested step: no LLM config means no agent, logged
 * once at startup, and the agent run route answers 503.
 */
export function createAgentRuntimeFromConfig(
  llm: LlmConfig | null,
  deps: Pick<AgentDeps, 'logger' | 'storage' | 'tasksFor'>,
): AgentRuntime | null {
  if (llm === null) {
    deps.logger.warn('OPENROUTER_API_KEY is not set: the agent is off and its route answers 503');
    return null;
  }
  return createAgentRuntime({
    ...deps,
    model: openRouterModel(llm),
    // Anthropic caches only on request: this sends OpenRouter's top-level
    // `cache_control`, which caches the prompt up to its last block (5 min).
    // Other providers cache on their own, so they get nothing extra.
    ...(llm.model.startsWith('anthropic/')
      ? { providerOptions: { openrouter: { cacheControl: { type: 'ephemeral' } } } }
      : {}),
  });
}
