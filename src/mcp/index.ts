import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createTaskService } from '../app/task-service.js';
import { connectLiveDb } from '../infra/db/live-db.js';
import { createTaskRepo } from '../infra/db/task-repo.js';
import { createMcpServer } from '../infra/mcp/server.js';
import { systemClock } from '../shared/clock.js';
import { loadConfig, loadMcpOwner } from '../shared/config.js';

const owner = loadMcpOwner();
// Stdout is reserved for the MCP transport.
const live = connectLiveDb({
  connectionString: loadConfig().databaseUrl,
  onError: () => {
    process.exitCode = 1;
  },
});
const server = createMcpServer(
  createTaskService({ repo: createTaskRepo(live.db, owner), clock: systemClock }),
);
process.stdin.once('end', () => {
  live.close().catch(() => {
    process.exitCode = 1;
  });
});
await server.connect(new StdioServerTransport());
