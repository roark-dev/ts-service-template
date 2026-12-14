import { describe, expect, it } from 'vitest';
import { actionsFor, matchesFilter } from './tasks';

describe('task views', () => {
  it('exposes only legal transitions', () => {
    expect(actionsFor('pending')).toEqual(['in_progress', 'canceled']);
    expect(actionsFor('in_progress')).toEqual(['done', 'canceled']);
    expect(actionsFor('done')).toEqual([]);
    expect(actionsFor('canceled')).toEqual([]);
  });
  it('counts only non-terminal tasks as active', () => {
    expect(matchesFilter('all', 'done')).toBe(true);
    expect(matchesFilter('active', 'pending')).toBe(true);
    expect(matchesFilter('active', 'in_progress')).toBe(true);
    expect(matchesFilter('active', 'canceled')).toBe(false);
    expect(matchesFilter('closed', 'done')).toBe(true);
    expect(matchesFilter('closed', 'pending')).toBe(false);
  });
});
