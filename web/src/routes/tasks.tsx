import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link, Outlet, redirect } from '@tanstack/react-router';
import { LogOut } from 'lucide-react';
import { Brand } from '../components/Brand';
import { Button } from '../components/ui/button';
import { TaskFilters } from '../features/tasks';

export const Route = createFileRoute('/tasks')({
  beforeLoad: async ({ context: { api, queryClient } }) => {
    if (!(await queryClient.fetchQuery(api.session))) throw redirect({ to: '/' });
  },
  component: Workspace,
});
function Workspace() {
  const logout = useMutation({
    mutationFn: async () => {
      const auth = await import('../api/auth');
      await auth.signOut();
      window.location.replace('/');
    },
  });
  return (
    <TaskFilters.Provider>
      <header className="flex h-20 items-center justify-between border-b border-border pr-16 pl-6">
        <Link to="/tasks" className="text-primary">
          <Brand />
        </Link>
        <Button variant="ghost" disabled={logout.isPending} onClick={() => logout.mutate()}>
          <LogOut size={16} />
          Sign out
        </Button>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-12">
        {logout.isError && <p role="alert">Sign out failed. Try again.</p>}
        <Outlet />
      </main>
    </TaskFilters.Provider>
  );
}
