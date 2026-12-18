/**
 * The example tool, list_tasks, called by a scripted model through Mastra.
 * The task use cases are a fake that records which user it was built for, so
 * these tests pin the tool's contract: who it runs as, what input it accepts,
 * what reaches the model, and what an internal fault looks like to the model.
 */
import type { UIMessageChunk } from 'ai';
import { describe, expect, it } from 'vitest';
import type { TaskService } from '../../app/task-service.js';
import type { Task } from '../../domain/task.js';
import { createLogger } from '../../shared/logger.js';
import { capturingLogger } from '../../shared/logger.testing.js';
import { createAgentRuntime } from './agent.js';
import { scriptedModel, textTurn, toolCallTurn } from './mock-model.testing.js';

const silent = createLogger({ level: 'silent', job: 'test' });

const TASK = {
  id: 'tsk_00000000-0000-7000-8000-000000000001',
  title: 'Write the report',
  status: 'pending',
  createdAtMs: 1_750_000_000_000,
  updatedAtMs: 1_750_000_000_000,
} satisfies Task;

interface ListCall {
  userId: string;
  limit: number;
  offset: number | undefined;
}

const notUnderTest = async (): Promise<never> => Promise.reject(new Error('not under test'));

/** Task use cases whose listTasks records each call and answers `tasks`. */
function fakeTasks(listTasks: (call: ListCall) => Promise<Task[]>) {
  const calls: ListCall[] = [];
  const tasksFor = (userId: string): TaskService => {
    return {
      createTask: notUnderTest,
      getTask: notUnderTest,
      transitionTask: notUnderTest,
      cancelStaleTasks: notUnderTest,
      listTasks: async (limit, offset) => {
        const call = { userId, limit, offset };
        calls.push(call);
        return listTasks(call);
      },
    };
  };
  return { tasksFor, calls };
}

type Model = ReturnType<typeof scriptedModel>;

/** The output of the tool call the model was sent on its last request. */
function toolOutput(model: Model): unknown {
  const prompt = model.doStreamCalls.at(-1)?.prompt ?? [];
  return prompt
    .flatMap((m) =>
      m.role === 'tool'
        ? m.content.flatMap((p) => (p.type === 'tool-result' ? [p.output] : []))
        : [],
    )
    .at(0);
}

async function run(
  model: Model,
  tasksFor: (userId: string) => TaskService,
  logger = silent,
): Promise<string> {
  const stream = await createAgentRuntime({ model, logger, tasksFor }).run({
    userId: 'usr_alice',
    conversationId: 'chat-1',
    message: 'What is on my list?',
  });
  const chunks: UIMessageChunk[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks.map((c) => (c.type === 'text-delta' ? c.delta : '')).join('');
}

describe('list_tasks', () => {
  it("lists the signed-in user's tasks, whatever the model passes", async () => {
    // A row with a field the wire schema does not declare.
    const row = { ...TASK, userId: 'usr_alice' };
    const { tasksFor, calls } = fakeTasks(async () => Promise.resolve([row]));
    const model = scriptedModel(toolCallTurn('list_tasks', {}), textTurn('One task.'));

    expect(await run(model, tasksFor)).toBe('One task.');
    // The user comes from the request context, and the limit defaults.
    expect(calls).toEqual([{ userId: 'usr_alice', limit: 100, offset: undefined }]);
    // Only the wire schema's fields reach the model.
    expect(toolOutput(model)).toEqual({ type: 'json', value: { tasks: [TASK] } });
  });

  it('passes the limit and offset through', async () => {
    const { tasksFor, calls } = fakeTasks(async () => Promise.resolve([]));
    const model = scriptedModel(
      toolCallTurn('list_tasks', { limit: 5, offset: 10 }),
      textTurn('None.'),
    );
    await run(model, tasksFor);
    expect(calls).toEqual([{ userId: 'usr_alice', limit: 5, offset: 10 }]);
  });

  it('rejects input outside the edge schema before the use case runs', async () => {
    const { tasksFor, calls } = fakeTasks(async () => Promise.resolve([]));
    const model = scriptedModel(toolCallTurn('list_tasks', { limit: 1000 }), textTurn('Oops.'));
    await run(model, tasksFor);
    expect(calls).toEqual([]);
    expect(JSON.stringify(toolOutput(model))).toMatch(/limit/);
  });

  it('logs an internal fault and shows the model only a fixed message', async () => {
    const { logger, lines } = capturingLogger();
    const { tasksFor } = fakeTasks(async () =>
      Promise.reject(new Error('relation "tasks" does not exist')),
    );
    const model = scriptedModel(toolCallTurn('list_tasks', {}), textTurn('Sorry.'));
    await run(model, tasksFor, logger);

    expect(JSON.stringify(toolOutput(model))).toContain('list_tasks failed for an internal reason');
    expect(JSON.stringify(model.doStreamCalls.at(-1)?.prompt)).not.toContain('relation');
    expect(lines).toContainEqual(
      expect.objectContaining({
        msg: 'agent tool failed',
        tool: 'list_tasks',
        userId: 'usr_alice',
      }),
    );
  });
});
