import { describe, expect, it } from 'vitest';
import { startLoop } from './run-loop.js';

describe('startLoop', () => {
  it('ticks repeatedly until stopped', async () => {
    let ticks = 0;
    const loop = startLoop({
      intervalMs: 1,
      tick: async () => {
        ticks++;
        return Promise.resolve();
      },
      onTickError: () => undefined,
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    loop.stop();
    await loop.done;
    expect(ticks).toBeGreaterThanOrEqual(2);
  });

  it('reports a tick failure and keeps looping', async () => {
    const errors: unknown[] = [];
    let ticks = 0;
    const loop = startLoop({
      intervalMs: 1,
      tick: async () => {
        ticks++;
        return ticks === 1 ? Promise.reject(new Error('boom')) : Promise.resolve();
      },
      onTickError: (err) => errors.push(err),
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    loop.stop();
    await loop.done;
    expect(errors).toHaveLength(1);
    expect(ticks).toBeGreaterThanOrEqual(2);
  });

  it('stop() during the sleep wakes it immediately (no interval-long shutdown)', async () => {
    const loop = startLoop({
      intervalMs: 60_000,
      tick: async () => Promise.resolve(),
      onTickError: () => undefined,
    });
    // Let the first tick complete and the loop enter its long sleep.
    await new Promise((resolve) => setTimeout(resolve, 10));
    loop.stop();
    // Resolves promptly despite the 60s interval; vitest's 5s timeout is the guard.
    await loop.done;
  });

  it('stop() during a running tick lets the tick finish, then exits without another tick', async () => {
    let ticks = 0;
    let finishTick: (() => void) | undefined;
    const loop = startLoop({
      intervalMs: 1,
      tick: async () => {
        ticks++;
        return new Promise<void>((resolve) => {
          finishTick = resolve;
        });
      },
      onTickError: () => undefined,
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(ticks).toBe(1);
    loop.stop();
    finishTick?.();
    await loop.done;
    expect(ticks).toBe(1);
  });

  it('stop() is idempotent', async () => {
    const loop = startLoop({
      intervalMs: 1,
      tick: async () => Promise.resolve(),
      onTickError: () => undefined,
    });
    loop.stop();
    loop.stop();
    await loop.done;
  });
});
