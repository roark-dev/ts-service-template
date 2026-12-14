import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { TaskFilters } from './filter';

const mount = () =>
  renderHook(
    () => ({
      filter: TaskFilters.useSelector((s) => s.filter),
      selectFilter: TaskFilters.useSelector((s) => s.selectFilter),
    }),
    { wrapper: TaskFilters.Provider },
  );
it('keeps the selected filter local to each provider', () => {
  const left = mount();
  const right = mount();
  act(() => {
    left.result.current.selectFilter('active');
  });
  expect(left.result.current.filter).toBe('active');
  expect(right.result.current.filter).toBe('all');
  expect(() => renderHook(() => TaskFilters.useSelector((s) => s.filter))).toThrow(/Provider/);
});
