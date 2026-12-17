import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { PropsWithChildren } from 'react';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { ListQuery, MAX_LIST_LIMIT } from '../../../../../src/shared/tasks';
import { createApi } from '../../../api/client';
import { TaskFilters } from '../stores/filter';
import { useTasks } from './useTasks';

it('loads server data with Query, filters locally, and refreshes after a mutation', async () => {
  const row = {
    id: 'tsk_00000000-0000-4000-8000-000000000001',
    title: 'Ship',
    status: 'done',
    createdAtMs: 1,
    updatedAtMs: 1,
  };
  const created = {
    ...row,
    id: 'tsk_00000000-0000-4000-8000-000000000002',
    title: 'Review',
    status: 'pending',
  };
  const rows = [row];
  const server = setupServer(
    http.get('http://localhost/trpc/tasks.list', () =>
      HttpResponse.json({ result: { data: rows } }),
    ),
    http.post('http://localhost/trpc/tasks.create', () => {
      rows.push(created);
      return HttpResponse.json({ result: { data: created } });
    }),
  );
  server.listen({ onUnhandledRequest: 'error' });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    const { result, unmount } = renderHook(() => useTasks(createApi('http://localhost', '')), {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={client}>
          <TaskFilters.Provider>{children}</TaskFilters.Provider>
        </QueryClientProvider>
      ),
    });
    await waitFor(() => expect(result.current.tasks).toEqual([row]));
    act(() => {
      result.current.selectFilter('active');
    });
    expect(result.current.tasks).toEqual([]);
    await act(async () => {
      await result.current.create.mutateAsync({ title: 'Review' });
    });
    await waitFor(() => expect(result.current.tasks).toEqual([row, created]));
    server.use(
      http.get('http://localhost/trpc/tasks.list', ({ request }) => {
        const params = z.string().parse(new URL(request.url).searchParams.get('input'));
        const { offset } = ListQuery.parse(JSON.parse(params));
        return HttpResponse.json({
          result: {
            data:
              offset === MAX_LIST_LIMIT
                ? [created]
                : Array.from({ length: MAX_LIST_LIMIT }, () => row),
          },
        });
      }),
    );
    await act(async () => {
      await client.invalidateQueries();
    });
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.tasks).toHaveLength(MAX_LIST_LIMIT + 1));
    expect(result.current.hasNextPage).toBe(false);
    unmount();
  } finally {
    server.close();
    client.clear();
  }
});
