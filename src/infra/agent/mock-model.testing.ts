/**
 * Scripted language models for agent tests: the AI SDK's MockLanguageModelV4
 * stands in for OpenRouter, so no test makes a network call. Each model
 * records the calls it received (`doStreamCalls`), which is how tests see the
 * prompt, the provider options and the tools Mastra sent.
 */
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

type StreamResult = Awaited<ReturnType<MockLanguageModelV4['doStream']>>;
type StreamPart = StreamResult['stream'] extends ReadableStream<infer P> ? P : never;

function finish(unified: 'stop' | 'tool-calls'): StreamPart {
  return {
    type: 'finish',
    finishReason: { unified, raw: unified },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
  };
}

function streamOf(parts: StreamPart[]): StreamResult {
  return {
    stream: simulateReadableStream({ chunks: parts, initialDelayInMs: null, chunkDelayInMs: null }),
  };
}

/** One model turn that streams `deltas` as a single text block. */
export function textTurn(...deltas: string[]): StreamResult {
  return streamOf([
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 'text-1' },
    ...deltas.map((delta): StreamPart => ({ type: 'text-delta', id: 'text-1', delta })),
    { type: 'text-end', id: 'text-1' },
    finish('stop'),
  ]);
}

/** One model turn that calls `toolName` with `input` and stops for its result. */
export function toolCallTurn(
  toolName: string,
  input: unknown,
  toolCallId = 'call-1',
): StreamResult {
  return streamOf([
    { type: 'stream-start', warnings: [] },
    { type: 'tool-call', toolCallId, toolName, input: JSON.stringify(input) },
    finish('tool-calls'),
  ]);
}

/** A model that plays `turns` in order, one per call. */
export function scriptedModel(...turns: StreamResult[]): MockLanguageModelV4 {
  return new MockLanguageModelV4({ doStream: turns });
}

/** A model whose every call streams `delta`, then fails mid-stream with `error`. */
export function failingMidStreamModel(delta: string, error: Error): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    doStream: async () => {
      const parts: StreamPart[] = [
        { type: 'stream-start', warnings: [] },
        { type: 'text-start', id: 'text-1' },
        { type: 'text-delta', id: 'text-1', delta },
      ];
      // Fails on the pull after the last part: erroring while parts are still
      // queued would discard them, and the failure would not be mid-stream.
      const stream = new ReadableStream<StreamPart>({
        pull: (controller) => {
          const part = parts.shift();
          if (part === undefined) controller.error(error);
          else controller.enqueue(part);
        },
      });
      return Promise.resolve({ stream });
    },
  });
}

/** A model whose every call fails before streaming anything. */
export function failingModel(error: Error): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    doStream: async () => Promise.reject(error),
  });
}
