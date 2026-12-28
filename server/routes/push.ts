import { and, eq, ne } from 'drizzle-orm';
import { Hono } from 'hono';

import type { AppEnv } from '../context';
import { db } from '../db';
import { pushDevices } from '../db/schema';
import { canPush } from '../lib/push';

export const pushRoutes = new Hono<AppEnv>();

/** Apple says not to count on a length. It goes into a path, so nothing but hex gets through. */
const APPLE_TOKEN = /^([0-9a-f]{2}){16,200}$/i;

/**
 * PUT /push/device — where to reach the phone that asks. One per session: a
 * new token replaces the old one, and signing out takes it along (ADR-0028),
 * so there is no call to remove it.
 */
pushRoutes.put('/device', async (c) => {
  const session = c.get('session');
  if (!session) return c.json({ error: 'Unauthorized' }, 401);

  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: 'A valid JSON body is required.' }, 400);
  const { platform, token, environment = 'production' } = body;
  if (platform !== 'ios') return c.json({ error: 'platform is ios.' }, 400);
  if (typeof token !== 'string' || !APPLE_TOKEN.test(token)) {
    return c.json({ error: 'token must be the device token in hex.' }, 400);
  }
  if (environment !== 'production' && environment !== 'sandbox') {
    return c.json({ error: 'environment is production or sandbox.' }, 400);
  }
  if (!canPush()) return c.json({ error: 'We can’t send push right now.', code: 'push_unavailable' }, 503);

  const device = { platform, token: token.toLowerCase(), environment, updatedAt: new Date() } as const;
  await db.transaction(async (tx) => {
    // The same phone, signed in as someone else before.
    await tx
      .delete(pushDevices)
      .where(and(eq(pushDevices.token, device.token), ne(pushDevices.sessionId, session.id)));
    await tx
      .insert(pushDevices)
      .values({ sessionId: session.id, ...device })
      .onConflictDoUpdate({ target: pushDevices.sessionId, set: device });
  });
  return c.json({ ok: true });
});
