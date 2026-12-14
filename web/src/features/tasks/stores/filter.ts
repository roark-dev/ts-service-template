import { createUiStore } from '../../../lib/store';
import type { Filter } from '../logic/tasks';

interface FilterState {
  filter: Filter;
  selectFilter: (value: Filter) => void;
}
export const TaskFilters = createUiStore<FilterState>((set) => ({
  filter: 'all',
  selectFilter: (filter) => set({ filter }),
}));
