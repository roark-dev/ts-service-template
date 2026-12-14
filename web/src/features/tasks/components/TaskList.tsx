import { Link } from '@tanstack/react-router';
import { ChevronRight, ListChecks, Plus } from 'lucide-react';
import type { UseFormReturn } from 'react-hook-form';
import type { Task } from '../../../api/client';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../../components/ui/tabs';
import { filters, type Filter } from '../logic/tasks';
import { Status } from './Status';

interface Props {
  tasks: Task[];
  filter: Filter;
  selectFilter: (value: Filter) => void;
  form: UseFormReturn<{ title: string }>;
  submit: () => void;
  busy: boolean;
  loadMore: (() => void) | undefined;
  loadingMore: boolean;
  error: string | undefined;
}

export function TaskList({
  tasks,
  form,
  filter,
  selectFilter,
  submit,
  busy,
  loadMore,
  loadingMore,
  error,
}: Props) {
  const validation = form.formState.errors.title?.message;
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">My tasks</h1>
      <form
        className="mt-6 flex gap-2"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label htmlFor="title" className="sr-only">
          Task title
        </label>
        <Input
          id="title"
          placeholder="What needs doing?"
          autoComplete="off"
          aria-invalid={!!validation}
          {...form.register('title')}
        />
        <Button className="h-12" disabled={busy}>
          <Plus size={16} />
          Add task
        </Button>
      </form>
      {(validation || error) && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {validation ?? error}
        </p>
      )}
      <Tabs
        className="mt-8"
        value={filter}
        onValueChange={(value) => {
          const tab = filters.find((item) => item === value);
          if (tab) selectFilter(tab);
        }}
      >
        <TabsList aria-label="Filter tasks">
          {filters.map((value) => (
            <TabsTrigger key={value} value={value}>
              {value}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent key={filter} value={filter} className="mt-5">
          {tasks.length ? (
            <ul className="divide-y divide-border border-y border-border">
              {tasks.map((task) => (
                <li key={task.id}>
                  <Link
                    to="/tasks/$id"
                    params={{ id: task.id }}
                    className="flex items-center gap-3 rounded-lg px-2 py-5 hover:bg-muted"
                  >
                    <span data-private="" className="min-w-0 flex-1 font-medium wrap-anywhere">
                      {task.title}
                    </span>
                    <Status value={task.status} />
                    <ChevronRight className="size-4 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="rounded-xl border border-dashed border-input px-6 py-14 text-center text-muted-foreground">
              <ListChecks className="mx-auto mb-3 size-8" />
              {filter === 'all' ? 'Add your first task above.' : 'No tasks in this view.'}
            </div>
          )}
        </TabsContent>
      </Tabs>
      {loadMore && (
        <Button variant="outline" className="mt-5" disabled={loadingMore} onClick={loadMore}>
          Load more tasks
        </Button>
      )}
    </>
  );
}
