import { initTRPC, TRPCError } from '@trpc/server';
import type { z } from 'zod';
import type { TaskService } from '../../app/task-service.js';
import { SessionWire } from '../../shared/session.js';
import {
  CreateTaskBody,
  ListQuery,
  TaskId,
  TaskListWire,
  TaskWire,
  TransitionBody,
} from '../../shared/tasks.js';
import { resolveTaskError } from './contract.js';

interface Context {
  user: z.infer<typeof SessionWire>;
  tasksFor: (owner: string) => TaskService;
}

const t = initTRPC.context<Context>().create({
  isDev: false,
  errorFormatter({ shape, error }) {
    // Return only declared fields. Even development responses must hide traces.
    return {
      ...shape,
      message: error.code,
      data: { ...shape.data, problem: resolveTaskError(error.cause)?.body },
    };
  },
});

const protectedProcedure = t.procedure.use(async ({ ctx, next }) => {
  if (!ctx.user) throw new TRPCError({ code: 'UNAUTHORIZED' });
  const result = await next({ ctx: { tasks: ctx.tasksFor(ctx.user.id) } });
  if (!result.ok) {
    const cause = result.error.cause;
    const failure = resolveTaskError(cause);
    if (failure) {
      const codes = { 400: 'BAD_REQUEST', 404: 'NOT_FOUND', 409: 'CONFLICT' } as const;
      throw new TRPCError({ code: codes[failure.status], cause });
    }
  }
  return result;
});

export const router = t.router({
  session: t.procedure.output(SessionWire).query(({ ctx }) => ctx.user),
  tasks: t.router({
    list: protectedProcedure
      .input(ListQuery)
      .output(TaskListWire)
      .query(async ({ ctx, input }) => ctx.tasks.listTasks(input.limit, input.offset)),
    get: protectedProcedure
      .input(TaskId)
      .output(TaskWire)
      .query(async ({ ctx, input }) => ctx.tasks.getTask(input.id)),
    create: protectedProcedure
      .input(CreateTaskBody)
      .output(TaskWire)
      .mutation(async ({ ctx, input }) => ctx.tasks.createTask(input.title)),
    transition: protectedProcedure
      .input(TransitionBody)
      .output(TaskWire)
      .mutation(async ({ ctx, input }) => ctx.tasks.transitionTask(input.id, input.to)),
  }),
});
export type AppRouter = typeof router;
