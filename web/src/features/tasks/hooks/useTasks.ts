import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { Api } from '../../../api/client';
import { matchesFilter } from '../logic/tasks';
import { TaskFilters } from '../stores/filter';

export function useTasks(api: Api) {
  const client = useQueryClient();
  const filter = TaskFilters.useSelector((s) => s.filter);
  const selectFilter = TaskFilters.useSelector((s) => s.selectFilter);
  const { data, error, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery(
    api.list,
  );
  const create = useMutation({
    mutationFn: api.create,
    onSuccess: async () => {
      selectFilter('all');
      await client.invalidateQueries({ queryKey: api.list.queryKey });
    },
  });
  return {
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
    tasks: (data?.pages.flat() ?? []).filter((task) => matchesFilter(filter, task.status)),
    filter,
    selectFilter,
    create,
    error,
  };
}
