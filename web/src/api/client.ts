import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { createTRPCClient, httpLink, isTRPCClientError } from '@trpc/client';
import type { AppRouter } from '../../../src/infra/http/router';
import { SessionWire } from '../../../src/shared/session';
import { MAX_LIST_LIMIT, TaskListWire, TaskWire } from '../../../src/shared/tasks';

// Keep tRPC's inferred output assignable to the parser even when the server changes.
function validate<T>(schema: { parse: (input: unknown) => T }, input: NoInfer<T>): T {
  return schema.parse(input);
}

export function createApi(origin: string, cookie: string) {
  const client = createTRPCClient<AppRouter>({
    links: [httpLink({ url: origin + '/trpc', headers: cookie ? { cookie } : {} })],
  });
  return {
    session: queryOptions({
      queryKey: ['session'],
      queryFn: async ({ signal }) =>
        validate(SessionWire, await client.session.query(undefined, { signal })),
    }),
    list: infiniteQueryOptions({
      queryKey: ['tasks'],
      initialPageParam: 0,
      queryFn: async ({ signal, pageParam: offset }) =>
        validate(TaskListWire, await client.tasks.list.query({ offset }, { signal })),
      getNextPageParam: (page, _pages, offset) =>
        page.length === MAX_LIST_LIMIT ? offset + page.length : undefined,
    }),
    detail: (id: Parameters<typeof client.tasks.get.query>[0]['id']) =>
      queryOptions({
        queryKey: ['tasks', id],
        queryFn: async ({ signal }) =>
          validate(TaskWire, await client.tasks.get.query({ id }, { signal })),
      }),
    create: async (input: Parameters<typeof client.tasks.create.mutate>[0]) =>
      validate(TaskWire, await client.tasks.create.mutate(input)),
    transition: async (input: Parameters<typeof client.tasks.transition.mutate>[0]) =>
      validate(TaskWire, await client.tasks.transition.mutate(input)),
  };
}
export type Api = ReturnType<typeof createApi>;
export type Task = Awaited<ReturnType<Api['create']>>;

export function errorMessage(error: unknown) {
  if (isTRPCClientError<AppRouter>(error)) {
    const code = error.data?.code;
    if (code === 'UNAUTHORIZED') return 'Your session expired. Sign in again.';
    if (code === 'NOT_FOUND') return 'Task not found.';
    if (code === 'CONFLICT') return 'The task has changed. Refresh to see its current status.';
    if (code === 'BAD_REQUEST') return 'Check the details and try again.';
  }
  return 'Something went wrong. Try again.';
}
