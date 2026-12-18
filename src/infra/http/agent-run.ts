/**
 * The agent's run endpoint: POST /api/agent/run with `{ conversationId,
 * message }`, sent by a signed-in user. It answers with the AI SDK UI message
 * stream (SSE), which `useChat` from `@ai-sdk/react` reads as is.
 * Conversation history lives server-side in the agent's memory, so a request
 * carries only the new message.
 *
 * A plain Express route rather than tRPC: the AI SDK stream is plain HTTP + SSE.
 */
import type { IncomingHttpHeaders } from 'node:http';
import { pipeUIMessageStreamToResponse } from 'ai';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import { AgentRequest, type AgentRuntime } from '../agent/index.js';

export const AGENT_RUN_PATH = '/api/agent/run';

export class UnauthenticatedError extends Error {
  constructor() {
    super('A signed-in session is required.');
    this.name = 'UnauthenticatedError';
  }
}

export class InvalidAgentRequestError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'InvalidAgentRequestError';
  }
}

/** No LLM is configured (OPENROUTER_API_KEY unset), so there is no agent. */
export class AgentUnavailableError extends Error {
  constructor() {
    super('The agent is not configured.');
    this.name = 'AgentUnavailableError';
  }
}

// The wire shape reuses the seam's field schemas, so the route and the agent
// cannot disagree on what a conversation id or a message is.
const RunBody = AgentRequest.pick({ conversationId: true, message: true });

export function agentRunHandler(deps: {
  getUser: (headers: IncomingHttpHeaders) => Promise<{ id: string } | null>;
  agent: AgentRuntime | null;
}): RequestHandler {
  return async (req, res) => {
    const user = await deps.getUser(req.headers);
    if (user === null) throw new UnauthenticatedError();
    const parsed = RunBody.safeParse(req.body);
    if (!parsed.success) throw new InvalidAgentRequestError(z.prettifyError(parsed.error));
    if (deps.agent === null) throw new AgentUnavailableError();

    // Stop the model call (and its token spend) when the client goes away.
    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) abort.abort();
    });
    // Auth stops here: the agent gets a plain user id, never the session.
    const stream = await deps.agent.run(
      { userId: user.id, ...parsed.data },
      { signal: abort.signal, requestId: res.get('x-request-id') },
    );
    await pipeUIMessageStreamToResponse({
      response: res,
      stream,
      headers: { 'Cache-Control': 'no-store' },
    });
  };
}
