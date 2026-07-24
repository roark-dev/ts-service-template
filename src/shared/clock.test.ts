import { describe, expect, it } from 'vitest';
import { isoToMs, msToIso, systemClock } from './clock.js';

describe('systemClock', () => {
  it('reads a plausible wall-clock timestamp', () => {
    const ms = systemClock.nowMs();
    expect(Number.isSafeInteger(ms)).toBe(true);
    expect(ms).toBeGreaterThan(1_700_000_000_000); // after 2023-11
  });
});

describe('msToIso', () => {
  it('converts a millisecond timestamp to ISO-8601', () => {
    expect(msToIso(0)).toBe('1970-01-01T00:00:00.000Z');
    expect(msToIso(1_700_000_000_000)).toBe('2023-11-14T22:13:20.000Z');
  });

  it('throws on non-integer input instead of yielding a bogus date', () => {
    expect(() => msToIso(Number.NaN)).toThrow(RangeError);
    expect(() => msToIso(1.5)).toThrow(RangeError);
  });
});

describe('isoToMs', () => {
  it('parses ISO-8601 back to milliseconds (round-trip)', () => {
    expect(isoToMs('2023-11-14T22:13:20.000Z')).toBe(1_700_000_000_000);
    expect(isoToMs(msToIso(123_456_789))).toBe(123_456_789);
  });

  it('parses a timestamptz-style offset string', () => {
    expect(isoToMs('2023-11-14 22:13:20+00')).toBe(1_700_000_000_000);
  });

  it('throws on an unparseable string instead of yielding NaN', () => {
    expect(() => isoToMs('not a date')).toThrow(RangeError);
  });
});
