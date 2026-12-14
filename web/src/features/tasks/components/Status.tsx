import { cva } from 'class-variance-authority';
import type { Task } from '../../../api/client';

const status = cva('inline-flex rounded-full px-3 py-1 text-xs font-medium', {
  variants: {
    value: {
      pending: 'bg-muted text-muted-foreground',
      in_progress: 'bg-primary/10 text-primary',
      done: 'bg-primary text-primary-foreground',
      canceled: 'bg-muted text-muted-foreground',
    },
  },
});
const labels = {
  pending: 'Pending',
  in_progress: 'In progress',
  done: 'Done',
  canceled: 'Canceled',
};
export function Status({ value }: { value: Task['status'] }) {
  return <span className={status({ value })}>{labels[value]}</span>;
}
