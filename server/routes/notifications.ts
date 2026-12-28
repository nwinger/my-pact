import { and, desc, eq, isNull, lte, sql } from 'drizzle-orm';
import { Hono } from 'hono';

import type { AppEnv } from '../context';
import { db } from '../db';
import { notifications } from '../db/schema';
import { wireNotification } from '../lib/notifications';
import { sweepFor } from '../lib/sweep';
import { isUuid } from './shared';

export const notificationRoutes = new Hono<AppEnv>();

/** What the caller may see: their own rows, once the time to tell has come. */
const visibleTo = (userId: string) =>
  and(eq(notifications.userId, userId), lte(notifications.sentAt, sql`now()`));

/**
 * GET /notifications — the newest 100 (ADR-0024). Closed days are swept
 * first, so a miss is in the inbox the first time someone looks.
 */
notificationRoutes.get('/', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);

  await sweepFor(me.id);
  const rows = await db
    .select()
    .from(notifications)
    .where(visibleTo(me.id))
    .orderBy(desc(notifications.sentAt), desc(notifications.id))
    .limit(100);
  return c.json({ notifications: rows.map(wireNotification) });
});

notificationRoutes.post('/read-all', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);

  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(visibleTo(me.id), isNull(notifications.readAt)));
  return c.json({ ok: true });
});

/** Someone else's row answers like one that doesn't exist. */
notificationRoutes.post('/:id/read', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);

  const id = c.req.param('id');
  const [row] = isUuid(id)
    ? await db
        .select()
        .from(notifications)
        .where(and(eq(notifications.id, id), visibleTo(me.id)))
    : [];
  if (!row) return c.json({ error: 'Not found' }, 404);
  if (!row.readAt) {
    await db.update(notifications).set({ readAt: new Date() }).where(eq(notifications.id, id));
  }
  return c.json({ ok: true });
});
