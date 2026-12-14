import { zodResolver } from '@hookform/resolvers/zod';
import { createFileRoute } from '@tanstack/react-router';
import { useForm } from 'react-hook-form';
import { CreateTaskBody } from '../../../src/shared/tasks';
import { errorMessage } from '../api/client';
import { TaskList, useTasks } from '../features/tasks';
import { track } from '../lib/analytics';

export const Route = createFileRoute('/tasks/')({
  loader: async ({ context: { api, queryClient } }) => {
    await queryClient.ensureInfiniteQueryData(api.list);
  },
  component: Tasks,
});
function Tasks() {
  const { api } = Route.useRouteContext();
  const {
    create,
    tasks,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
    filter,
    selectFilter,
    error,
  } = useTasks(api);
  const form = useForm({ resolver: zodResolver(CreateTaskBody) });
  const submit = form.handleSubmit((values) =>
    create.mutate(values, {
      onSuccess: () => {
        form.reset();
        track('task_created');
      },
    }),
  );
  return (
    <TaskList
      form={form}
      submit={() => {
        void submit();
      }}
      tasks={tasks}
      loadMore={
        hasNextPage
          ? () => {
              void fetchNextPage();
            }
          : undefined
      }
      loadingMore={isFetchingNextPage}
      filter={filter}
      selectFilter={selectFilter}
      busy={create.isPending}
      error={error || create.error ? errorMessage(error ?? create.error) : undefined}
    />
  );
}
