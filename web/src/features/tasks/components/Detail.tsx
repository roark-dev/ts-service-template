import { Link } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import type { Task } from '../../../api/client';
import { Button } from '../../../components/ui/button';
import { actionsFor } from '../logic/tasks';
import { Status } from './Status';

const labels = {
  pending: 'Reopen',
  in_progress: 'Start task',
  done: 'Mark done',
  canceled: 'Cancel task',
};
interface Props {
  task: Task;
  change: (to: Task['status']) => void;
  busy: boolean;
  error: string | undefined;
}
export function Detail({ task, change, busy, error }: Props) {
  return (
    <>
      <Button asChild variant="link" size="inline">
        <Link to="/tasks">
          <ArrowLeft size={15} />
          All tasks
        </Link>
      </Button>
      <div className="my-6 space-y-4 border-y border-border py-8">
        <Status value={task.status} />
        <h1 data-private="" className="text-3xl font-semibold tracking-tight wrap-anywhere">
          {task.title}
        </h1>
        <p className="text-sm text-muted-foreground">
          Created {new Date(task.createdAtMs).toISOString().slice(0, 10)}
        </p>
      </div>
      <div className="flex gap-2">
        {actionsFor(task.status).map((to) => (
          <Button
            key={to}
            variant={to === 'canceled' ? 'outline' : 'default'}
            disabled={busy}
            onClick={() => change(to)}
          >
            {labels[to]}
          </Button>
        ))}
      </div>
      {error && (
        <p role="alert" className="mt-4 text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
