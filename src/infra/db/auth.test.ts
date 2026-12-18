import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import supertest from 'supertest';
import { it, expect } from 'vitest';
import { z } from 'zod';
import { createTaskService } from '../../app/task-service.js';
import { systemClock } from '../../shared/clock.js';
import { createLogger } from '../../shared/logger.js';
import { TaskWire } from '../../shared/tasks.js';
import { buildApp } from '../http/app.js';
import { createAuth } from './auth.js';
import { createMigratedTestDb } from './pglite.testing.js';
import { member } from './schema.js';
import { createTaskRepo } from './task-repo.js';

it('stores sessions in Postgres and isolates two users across requests', async () => {
  const db = await createMigratedTestDb();
  try {
    const origin = 'http://localhost:5173';
    const auth = createAuth(db.db, { origin, secret: randomBytes(32).toString('hex') });
    const app = buildApp({
      agent: null,
      auth,
      logger: createLogger({ level: 'silent', job: 'test' }),
      tasksFor: (owner) =>
        createTaskService({ repo: createTaskRepo(db.db, owner), clock: systemClock }),
    });
    await supertest(app)
      .get('/trpc/session')
      .expect(200, { result: { data: null } });
    let firstId: string | undefined;
    for (const name of ['Alice', 'Bob']) {
      const agent = supertest.agent(app);
      await agent
        .post('/api/auth/sign-up/email')
        .set('origin', origin)
        .send({ name, email: name + '@example.org', password: 'long-password' })
        .expect(200);
      const [identity] = await db.db
        .select({ id: member.id, name: member.name })
        .from(member)
        .where(eq(member.name, name));
      expect(identity).toBeDefined();
      await agent.get('/trpc/session').expect(200, { result: { data: identity } });
      const url = '/trpc/tasks.list?input=%7B%7D';
      await agent.get(url).expect(200, { result: { data: [] } });
      if (firstId !== undefined) {
        const id = firstId;
        await agent
          .get('/trpc/tasks.get?input=' + encodeURIComponent(JSON.stringify({ id })))
          .expect(404);
        await agent.post('/trpc/tasks.transition').send({ id, to: 'in_progress' }).expect(404);
      }
      const created = await agent.post('/trpc/tasks.create').send({ title: name }).expect(200);
      firstId = z
        .object({ result: z.object({ data: z.object({ id: TaskWire.shape.id }) }) })
        .parse(created.body).result.data.id;
      expect(JSON.stringify(created.body)).not.toContain('userId');

      expect((await agent.get(url)).body).toMatchObject({ result: { data: [{ title: name }] } });
    }
  } finally {
    await db.close();
  }
}, 20000);
