import { describe, expect, it } from 'vitest';
import { InvalidTitleError, InvalidTransitionError } from './errors.js';

// Upper layers map these by instanceof and surface name/message/fields to
// clients — pin all three so a refactor can't silently degrade the contract.

describe('InvalidTitleError', () => {
  it('carries a stable name and the reason in its message', () => {
    const err = new InvalidTitleError('must not be empty');
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('InvalidTitleError');
    expect(err.message).toBe('Invalid task title: must not be empty');
  });
});

describe('InvalidTransitionError', () => {
  it('carries a stable name and the offending edge as data', () => {
    const err = new InvalidTransitionError('pending', 'done');
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('InvalidTransitionError');
    expect(err.from).toBe('pending');
    expect(err.to).toBe('done');
    expect(err.message).toBe('Invalid task transition: pending -> done');
  });
});
