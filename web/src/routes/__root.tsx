import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  Scripts,
  type ErrorComponentProps,
} from '@tanstack/react-router';
import { Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage, type Api } from '../api/client';
import { Button } from '../components/ui/button';
import { logger } from '../lib/logger';
import '../styles.css';

function RouteError({ error }: ErrorComponentProps) {
  useEffect(() => logger.error(error), [error]);
  return (
    <main className="mx-auto max-w-lg space-y-6 p-12">
      <h1 className="text-2xl font-semibold">{errorMessage(error)}</h1>
      <Button asChild>
        <a href="/">Go home</a>
      </Button>
    </main>
  );
}
export const Route = createRootRouteWithContext<{ queryClient: QueryClient; api: Api }>()({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Ridgeline · Tasks' },
    ],
  }),
  headers: () => ({ 'Cache-Control': 'private, no-store' }),
  errorComponent: RouteError,
  notFoundComponent: () => (
    <main className="p-12">
      <h1>Page not found</h1>
      <a href="/">Go home</a>
    </main>
  ),
  component: Root,
  shellComponent: ({ children }) => (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  ),
});
function Root() {
  const [dark, setDark] = useState(false);
  return (
    <div className={dark ? 'dark' : ''}>
      <div className="relative min-h-dvh bg-background text-foreground">
        <Button
          variant="ghost"
          size="icon"
          className="absolute top-5 right-5 z-10"
          aria-label={dark ? 'Use light mode' : 'Use dark mode'}
          onClick={() => setDark(!dark)}
        >
          {dark ? <Sun size={19} /> : <Moon size={19} />}
        </Button>
        <Outlet />
      </div>
    </div>
  );
}
