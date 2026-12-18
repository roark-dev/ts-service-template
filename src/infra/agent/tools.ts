/**
 * The agent's tools, over the app's use cases. `list_tasks` is the worked
 * example; copy its shape for each new tool:
 *
 * 1. Take the use cases as a dependency (here `tasksFor`, the same factory
 *    the API's tRPC router uses). Never import db/: lint bans it here.
 * 2. Validate the model's input with a Zod schema (`inputSchema`). Reuse the
 *    edge schemas in shared/ so the tool and the API accept the same input.
 * 3. Read who is asking from `requestContext` (set by the runtime from the
 *    validated AgentRequest), never from the model's input, so every call is
 *    scoped to the signed-in user.
 * 4. Parse the result with its wire schema: only declared fields reach the
 *    model.
 * 5. Describe the tool in `description` and name it in the agent's
 *    instructions (./agent.ts).
 *
 * A thrown error reaches the model as the tool's result. `call` logs it and
 * gives the model a fixed message, never SQL or internal ids. When a tool can
 * raise an error the model can fix (a bad title, a wrong status), rethrow that
 * typed error from `call` so its message reaches the model.
 */
import type { ToolsInput } from '@mastra/core/agent';
import type { RequestContext } from '@mastra/core/request-context';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import type { TaskService } from '../../app/task-service.js';
import type { Logger } from '../../shared/logger.js';
import { ListQuery, MAX_LIST_LIMIT, TaskListWire } from '../../shared/tasks.js';
import { AgentRequest } from './runtime.js';

/** What every tool can read from its `requestContext`. */
export interface AgentContext {
  readonly userId: string;
  readonly conversationId: string;
}

const ToolContext = z.strictObject({ userId: AgentRequest.shape.userId });

export interface AgentToolDeps {
  /** The signed-in user's task use cases. */
  readonly tasksFor: (userId: string) => TaskService;
  readonly logger: Logger;
}

export function createAgentTools(deps: AgentToolDeps): ToolsInput {
  /** Runs one tool call for the request's user, hiding internal faults from the model. */
  async function call<T>(
    tool: string,
    requestContext: RequestContext,
    run: (userId: string) => Promise<T>,
  ): Promise<T> {
    const { userId } = ToolContext.parse({ userId: requestContext.get('userId') });
    try {
      return await run(userId);
    } catch (err) {
      deps.logger.error({ err, tool, userId }, 'agent tool failed');
      // The cause stays server-side: the model sees only the message.
      throw new Error(`${tool} failed for an internal reason`, { cause: err });
    }
  }

  return {
    list_tasks: createTool({
      id: 'list_tasks',
      description: `List the user's tasks, oldest first: each with its id, title, status (pending, in_progress, done or canceled) and createdAtMs and updatedAtMs (Unix milliseconds). Returns at most limit tasks (1 to ${String(MAX_LIST_LIMIT)}, default ${String(MAX_LIST_LIMIT)}); pass offset to skip that many and page on.`,
      inputSchema: ListQuery,
      execute: async ({ limit, offset }, { requestContext }) =>
        call('list_tasks', requestContext, async (userId) => ({
          tasks: TaskListWire.parse(await deps.tasksFor(userId).listTasks(limit, offset)),
        })),
    }),
  };
}
