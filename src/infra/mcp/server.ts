import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { TaskService } from '../../app/task-service.js';
import { ListQuery, TaskListWire } from '../../shared/tasks.js';

export function createMcpServer(service: Pick<TaskService, 'listTasks'>) {
  const server = new McpServer({ name: 'tasks', version: '1' });
  server.registerTool(
    'list_tasks',
    {
      description: 'List tasks for the configured account, oldest first.',
      annotations: { readOnlyHint: true },
      inputSchema: ListQuery,
      outputSchema: z.object({ tasks: TaskListWire }),
    },
    async ({ limit, offset }) => {
      try {
        const tasks = TaskListWire.parse(await service.listTasks(limit, offset));
        return {
          structuredContent: { tasks },
          content: [{ type: 'text', text: JSON.stringify(tasks) }],
        };
      } catch {
        return { isError: true, content: [{ type: 'text', text: 'Unable to list tasks.' }] };
      }
    },
  );
  return server;
}
