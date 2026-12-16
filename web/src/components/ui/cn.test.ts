// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { cn } from './cn';

// The control-size tokens in styles.css are custom spacing keys, so the merger
// must know them or a caller's override would sit beside the default and lose.
describe('cn', () => {
  it.each([
    ['h-control px-control-x', 'h-auto px-0', 'h-auto px-0'],
    ['size-control-sm', 'size-5', 'size-5'],
    ['h-control-sm px-control-x-sm', 'h-control', 'px-control-x-sm h-control'],
    ['px-control-x', 'pl-9', 'px-control-x pl-9'],
  ])('lets %s yield to %s', (base, override, merged) => {
    expect(cn(base, override)).toBe(merged);
  });
});
