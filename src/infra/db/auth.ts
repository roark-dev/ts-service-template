import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { fromNodeHeaders, toNodeHandler } from 'better-auth/node';
import type { AuthAdapter } from '../http/app.js';
import * as schema from './schema.js';
import type { Db } from './task-repo.js';

export function createAuth(db: Db, config: { origin: string; secret: string }): AuthAdapter {
  const auth = betterAuth({
    database: drizzleAdapter(db, { provider: 'pg', schema: { ...schema, user: schema.member } }),
    baseURL: config.origin,
    secret: config.secret,
    emailAndPassword: { enabled: true },
  });
  const handle = toNodeHandler(auth);
  return {
    handle: (req, res, next) => {
      handle(req, res).catch(next);
    },
    async getUser(headers) {
      const session = await auth.api.getSession({ headers: fromNodeHeaders(headers) });
      return session === null ? null : { id: session.user.id, name: session.user.name };
    },
  };
}
