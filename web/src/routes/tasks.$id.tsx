import { useMutation, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, notFound } from '@tanstack/react-router';
import { TaskId } from '../../../src/shared/tasks';
import { errorMessage } from '../api/client';
import { Detail } from '../features/tasks';
import { track } from '../lib/analytics';

export const Route = createFileRoute('/tasks/$id')({
  loader: async ({ context: { api, queryClient }, params }) => {
    const parsed = TaskId.safeParse(params);
    if (!parsed.success) throw notFound();
    await queryClient.ensureQueryData(api.detail(parsed.data.id));
  },
  component: TaskDetail,
});

function TaskDetail() {
  const { api, queryClient } = Route.useRouteContext();
  // The loader already rejected a malformed id; parsing again types it.
  const id = Route.useParams({ select: (params) => TaskId.parse(params).id });
  const { data: task } = useSuspenseQuery(api.detail(id));
  const change = useMutation({
    mutationFn: api.transition,
    onSuccess: async (updated) => {
      queryClient.setQueryData(api.detail(id).queryKey, updated);
      await queryClient.invalidateQueries({ queryKey: api.list.queryKey, exact: true });
      track('task_transitioned');
    },
  });
  return (
    <Detail
      task={task}
      change={(to) => change.mutate({ id, to })}
      busy={change.isPending}
      error={change.error ? errorMessage(change.error) : undefined}
    />
  );
}
