/**
 * The single source of wall-clock time. Keeping `Date.now()` behind one module
 * (lint-enforced: eslint.config.mjs bans `Date.now()`/`new Date()` everywhere
 * else in src/**) makes every other layer deterministic and testable — time is
 * passed in as a value, and tests inject a fixed Clock.
 */
export interface Clock {
  nowMs: () => number;
}

export const systemClock: Clock = {
  nowMs: () => Date.now(),
};

/**
 * Convert a Unix-millisecond timestamp (already a value) to an ISO-8601 string
 * for timestamptz columns. Lives here because `new Date(...)` is lint-banned
 * everywhere else; this is a pure value conversion, not a wall-clock read.
 */
export function msToIso(ms: number): string {
  if (!Number.isSafeInteger(ms)) {
    throw new RangeError(`Not a safe-integer millisecond timestamp: ${String(ms)}`);
  }
  return new Date(ms).toISOString();
}

/**
 * Parse an ISO-8601 / timestamptz string to Unix milliseconds. A pure value
 * conversion living here because `new Date(...)` is lint-banned everywhere
 * else. Throws on an unparseable string rather than yielding `NaN` — a bad
 * timestamp is a loud bug.
 */
export function isoToMs(iso: string): number {
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms)) {
    throw new RangeError(`Not a parseable ISO timestamp: ${JSON.stringify(iso)}`);
  }
  return ms;
}
