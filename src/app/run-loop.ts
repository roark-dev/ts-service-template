/**
 * Interruptible resident-service loop: tick, sleep, repeat — with a stop()
 * that wakes the sleep immediately so shutdown never waits out an interval.
 * The wiring shells (src/worker/index.ts) hold no loop logic of their own;
 * everything decision-shaped lives here, where it is tested.
 */
export interface RunLoopOptions {
  readonly intervalMs: number;
  /** One unit of work. A rejection is reported to onTickError; the loop continues. */
  readonly tick: () => Promise<void>;
  /** A tick failure must never kill the resident loop — log it and carry on. */
  readonly onTickError: (err: unknown) => void;
}

export interface LoopHandle {
  /** Idempotent; wakes an in-flight sleep. A running tick finishes first. */
  readonly stop: () => void;
  /** Resolves once the loop has fully exited. Never rejects. */
  readonly done: Promise<void>;
}

export function startLoop(options: RunLoopOptions): LoopHandle {
  // AbortController + a function read rather than a captured boolean: the type
  // checker narrows a `let stopped` flag (and even a narrowed property) to
  // "always false" across awaits because it cannot see the closure mutation —
  // tripping no-unnecessary-condition. A call expression is re-evaluated
  // fresh every time, so this stays honest under the strict lint set.
  const controller = new AbortController();
  const stopRequested = (): boolean => controller.signal.aborted;
  let wake: (() => void) | undefined;

  const stop = (): void => {
    controller.abort();
    wake?.();
  };

  const done = (async (): Promise<void> => {
    for (;;) {
      if (stopRequested()) break;
      try {
        await options.tick();
      } catch (err) {
        options.onTickError(err);
      }
      if (stopRequested()) break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, options.intervalMs);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      wake = undefined;
    }
  })();

  return { stop, done };
}
