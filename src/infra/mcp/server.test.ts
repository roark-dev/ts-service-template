import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { it, expect, vi } from 'vitest';
import { createMcpServer } from './server.js';

it('exposes only a bounded task list with validated output and opaque failures', async () => {
  const listTasks = vi.fn().mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('secret'));
  const server = createMcpServer({ listTasks });
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  try {
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['list_tasks']);
    const call = async (limit: number) =>
      client.callTool({ name: 'list_tasks', arguments: { limit } });
    expect((await call(101)).isError).toBe(true);
    expect(listTasks).not.toHaveBeenCalled();
    expect((await call(3)).structuredContent).toEqual({ tasks: [] });
    expect(listTasks).toHaveBeenCalledWith(3, undefined);
    const failure = await call(1);
    expect(failure.isError).toBe(true);
    expect(JSON.stringify(failure)).not.toContain('secret');
  } finally {
    await client.close();
    await server.close();
  }
});
