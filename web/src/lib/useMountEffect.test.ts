import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useMountEffect } from './useMountEffect';

it('keeps the original setup and cleanup across rerenders', () => {
  const cleanup = vi.fn<() => void>();
  const setup = vi.fn<(id: string) => () => void>(() => cleanup);
  const { rerender, unmount } = renderHook((id: string) => useMountEffect(() => setup(id)), {
    initialProps: 'first',
  });
  rerender('second');
  expect(setup).toHaveBeenCalledExactlyOnceWith('first');
  expect(cleanup).not.toHaveBeenCalled();
  unmount();
  expect(cleanup).toHaveBeenCalledOnce();
});

it('allows setup without cleanup and runs it again on a new mount', () => {
  const setup = vi.fn<() => void>();
  renderHook(() => useMountEffect(setup)).unmount();
  renderHook(() => useMountEffect(setup)).unmount();
  expect(setup).toHaveBeenCalledTimes(2);
});

it('balances setup and cleanup during Strict Mode replay', () => {
  const events: string[] = [];
  const { unmount } = renderHook(
    () =>
      useMountEffect(() => {
        events.push('setup');
        return () => {
          events.push('cleanup');
        };
      }),
    { reactStrictMode: true },
  );
  expect(events).toEqual(['setup', 'cleanup', 'setup']);
  unmount();
  expect(events).toEqual(['setup', 'cleanup', 'setup', 'cleanup']);
});
