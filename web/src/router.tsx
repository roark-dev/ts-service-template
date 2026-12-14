import { QueryClient } from '@tanstack/react-query';
import { createRouter } from '@tanstack/react-router';
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query';
import { createIsomorphicFn } from '@tanstack/react-start';
import { getRequestHeader } from '@tanstack/react-start/server';
import { createApi } from './api/client';
import { routeTree } from './routeTree.gen';

const makeApi = createIsomorphicFn()
  .server(() => createApi(SSR_API_ORIGIN, getRequestHeader('cookie') ?? ''))
  .client(() => createApi('', ''));

export function getRouter() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 15000, retry: false } },
  });
  const router = createRouter({
    routeTree,
    context: { queryClient, api: makeApi() },
    scrollRestoration: true,
  });
  setupRouterSsrQueryIntegration({ router, queryClient });
  return router;
}
declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
