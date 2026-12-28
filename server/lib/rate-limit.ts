import { sql } from 'drizzle-orm';
import { createMiddleware } from 'hono/factory';

import type { AppEnv } from '../context';
import { db } from '../db';
import { requestLimits } from '../db/schema';

/**
 * A fixed window per signed-in person, for our own routes: Better Auth's
 * limiter only sees /auth/* (ADR-0017). One statement, so parallel requests
 * can't slip past. On in every environment.
 */
export function rateLimit(rule: { name: string; max: number; windowSeconds: number }) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const me = c.get('user');
    if (!me) return c.json({ error: 'Unauthorized' }, 401);

    const windowStart = sql`now() - make_interval(secs => ${rule.windowSeconds})`;
    const expired = sql`${requestLimits.windowStart} < ${windowStart}`;
    const [row] = await db
      .insert(requestLimits)
      .values({ key: `${rule.name}:${me.id}`, count: 1, windowStart: sql`now()` })
      .onConflictDoUpdate({
        target: requestLimits.key,
        set: {
          count: sql`case when ${expired} then 1 else ${requestLimits.count} + 1 end`,
          windowStart: sql`case when ${expired} then now() else ${requestLimits.windowStart} end`,
        },
      })
      .returning();

    if (row.count > rule.max) {
      const ends = row.windowStart.getTime() + rule.windowSeconds * 1000;
      c.header('Retry-After', String(Math.max(1, Math.ceil((ends - Date.now()) / 1000))));
      return c.json({ error: 'Too many tries. Wait a while and try again.', code: 'too_many' }, 429);
    }
    await next();
  });
}
