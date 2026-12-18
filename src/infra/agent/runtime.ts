/**
 * The seam's types (re-exported by ./index.ts, the only file outside this
 * module may import). Everything crossing it is plain, serializable data, so
 * an HTTP client can implement AgentRuntime with no change to its callers:
 * a Zod-validated AgentRequest in, a stream of AI SDK UI message chunks (JSON
 * events) out. No Express request, no Better Auth session: the API resolves
 * auth and passes a plain user id.
 */
import type { UIMessageChunk } from 'ai';
import { z } from 'zod';

export const MAX_MESSAGE_LENGTH = 4_000;

// The caller names the conversation: a client-generated id, or the id of the
// record the conversation is about. It is scoped to the user (threadIdFor), so
// naming another user's conversation id reaches nothing of theirs.
const CONVERSATION_ID = /^[A-Za-z0-9_-]{1,128}$/;

export const AgentRequest = z.strictObject({
  /** The signed-in user, resolved by the caller from its own session. */
  userId: z.string().min(1),
  conversationId: z
    .string()
    .regex(CONVERSATION_ID, 'expected a conversation id: 1-128 letters, digits, _ or -'),
  message: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
});
export type AgentRequest = z.infer<typeof AgentRequest>;

/** Transport concerns, not request data: an HTTP client maps these to its request. */
export interface AgentRunOptions {
  /** Aborts the model call, e.g. when the client disconnects. */
  readonly signal?: AbortSignal;
  /** The caller's request id, so the agent's log lines join the request's. */
  readonly requestId?: string | undefined;
}

export interface AgentRuntime {
  /** Runs one request (validated again here, so it takes AgentRequest's input type) and streams the agent's reply as AI SDK UI message chunks. */
  run(
    input: z.input<typeof AgentRequest>,
    options?: AgentRunOptions,
  ): Promise<ReadableStream<UIMessageChunk>>;
}
