import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { InvalidTitleError } from './errors.js';
import {
  canTransition,
  isTerminal,
  MAX_TITLE_LENGTH,
  normalizeTitle,
  staleCutoffMs,
  TASK_STATUSES,
  type TaskStatus,
} from './task.js';

const statusArb = fc.constantFrom<TaskStatus>(...TASK_STATUSES);

describe('canTransition', () => {
  it('allows the documented forward edges', () => {
    expect(canTransition('pending', 'in_progress')).toBe(true);
    expect(canTransition('pending', 'canceled')).toBe(true);
    expect(canTransition('in_progress', 'done')).toBe(true);
    expect(canTransition('in_progress', 'canceled')).toBe(true);
  });

  it('rejects skipping straight from pending to done', () => {
    expect(canTransition('pending', 'done')).toBe(false);
  });

  it('property: no transition ever leaves a terminal status', () => {
    fc.assert(
      fc.property(statusArb, statusArb, (from, to) => {
        if (isTerminal(from)) expect(canTransition(from, to)).toBe(false);
      }),
    );
  });

  it('property: no self-transitions', () => {
    fc.assert(
      fc.property(statusArb, (status) => {
        expect(canTransition(status, status)).toBe(false);
      }),
    );
  });

  it('property: every non-terminal status can reach a terminal one (no dead ends)', () => {
    fc.assert(
      fc.property(statusArb, (from) => {
        if (!isTerminal(from)) {
          expect(TASK_STATUSES.some((to) => canTransition(from, to) && isTerminal(to))).toBe(true);
        }
      }),
    );
  });
});

describe('isTerminal', () => {
  it('marks exactly done and canceled as terminal', () => {
    expect(TASK_STATUSES.filter(isTerminal)).toEqual(['done', 'canceled']);
  });
});

describe('normalizeTitle', () => {
  it('trims surrounding whitespace', () => {
    expect(normalizeTitle('  write tests  ')).toBe('write tests');
  });

  it('rejects empty and whitespace-only titles', () => {
    expect(() => normalizeTitle('')).toThrow(InvalidTitleError);
    expect(() => normalizeTitle('   \t\n')).toThrow('must not be empty');
  });

  it('accepts a title of exactly the maximum length and rejects one over it', () => {
    expect(normalizeTitle('a'.repeat(MAX_TITLE_LENGTH))).toHaveLength(MAX_TITLE_LENGTH);
    expect(() => normalizeTitle('a'.repeat(MAX_TITLE_LENGTH + 1))).toThrow(
      `must be at most ${String(MAX_TITLE_LENGTH)} characters`,
    );
  });

  it('property: any accepted title is trimmed, non-empty, and within bounds', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), (raw) => {
        let normalized: string;
        try {
          normalized = normalizeTitle(raw);
        } catch (err) {
          expect(err).toBeInstanceOf(InvalidTitleError);
          return;
        }
        expect(normalized).toBe(normalized.trim());
        expect(normalized.length).toBeGreaterThan(0);
        expect(normalized.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
      }),
    );
  });
});

describe('staleCutoffMs', () => {
  it('subtracts the staleness window from now', () => {
    expect(staleCutoffMs(1_000_000, 400)).toBe(999_600);
  });

  it('rejects a non-positive window (a config bug, not a valid sweep-everything)', () => {
    expect(() => staleCutoffMs(1_000_000, 0)).toThrow('staleAfterMs must be positive, got 0');
    expect(() => staleCutoffMs(1_000_000, -5)).toThrow(RangeError);
  });
});
