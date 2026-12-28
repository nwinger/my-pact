import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';

import { auth } from '../auth';
import type { AppEnv } from '../context';
import { db } from '../db';
import { account, user } from '../db/schema';
import { deleteAccount } from '../lib/delete-account';
import { findLinked, readProof } from '../lib/identity';
import { rateLimit } from '../lib/rate-limit';
import { normalizeUsername } from '../lib/username';
import { ownProfile } from './shared';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const users = new Hono<AppEnv>();

users.get('/me', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);
  return c.json(await ownProfile(me));
});

users.patch('/me', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);

  const body = await c.req.json<{
    username?: unknown;
    timezone?: unknown;
    notificationTime?: unknown;
    remindersEnabled?: unknown;
    missNotice?: unknown;
  }>();

  const update: Partial<typeof user.$inferInsert> = {};

  if (body.username !== undefined) {
    const result = normalizeUsername(body.username);
    if ('error' in result) return c.json({ error: result.error }, 400);
    update.name = result.name;
  }
  if (body.timezone !== undefined) {
    if (typeof body.timezone !== 'string' || !isValidTimezone(body.timezone)) {
      return c.json({ error: 'Invalid IANA timezone.' }, 400);
    }
    update.timezone = body.timezone;
  }
  if (body.notificationTime !== undefined) {
    if (typeof body.notificationTime !== 'string' || !TIME_RE.test(body.notificationTime)) {
      return c.json({ error: 'Notification time must be HH:MM.' }, 400);
    }
    update.notificationTime = body.notificationTime;
  }
  if (body.remindersEnabled !== undefined) {
    if (typeof body.remindersEnabled !== 'boolean') {
      return c.json({ error: 'remindersEnabled must be true or false.' }, 400);
    }
    update.remindersEnabled = body.remindersEnabled;
  }
  if (body.missNotice !== undefined) {
    if (body.missNotice !== 'now' && body.missNotice !== 'reminder') {
      return c.json({ error: 'missNotice is now or reminder.' }, 400);
    }
    update.missNotice = body.missNotice;
  }
  if (Object.keys(update).length === 0) {
    return c.json({ error: 'Nothing to update.' }, 400);
  }

  const [updated] = await db
    .update(user)
    .set({ ...update, updatedAt: new Date() })
    .where(eq(user.id, me.id))
    .returning();

  return c.json(await ownProfile(updated));
});

/** A proof for deleting must be made for deleting, not kept from an earlier sign-in. */
const FRESH_MS = 10 * 60_000;

/**
 * POST /users/me/delete — with the password, or with a fresh Apple or Google
 * proof. Limited, because it answers whether a password is right.
 */
users.post(
  '/me/delete',
  rateLimit({ name: 'delete-account', max: 5, windowSeconds: 3600 }),
  async (c) => {
    const me = c.get('user')!;
    const body = await c.req.json<Record<string, unknown>>().catch(() => null);
    if (!body) return c.json({ error: 'A valid JSON body is required.' }, 400);

    if (body.provider !== undefined) {
      const identity = await readProof(body);
      if ('status' in identity) {
        return c.json({ error: identity.error, code: identity.code }, identity.status);
      }
      if (Date.now() - identity.issuedAt.getTime() > FRESH_MS) {
        return c.json({ error: 'Confirm that it’s you once more.', code: 'invalid_token' }, 401);
      }
      if ((await findLinked(identity))?.userId !== me.id) {
        return c.json({ error: 'That isn’t the one you sign in with.', code: 'wrong_account' }, 400);
      }
      await identity.spend();
    } else {
      const [credential] = await db
        .select()
        .from(account)
        .where(and(eq(account.userId, me.id), eq(account.providerId, 'credential')));
      if (!credential?.password) {
        return c.json({ error: 'Confirm with Apple or Google.', code: 'proof_required' }, 400);
      }
      const { password } = await auth.$context;
      const matches =
        typeof body.password === 'string' &&
        (await password.verify({ hash: credential.password, password: body.password }));
      if (!matches) return c.json({ error: 'That password isn’t right.', code: 'wrong_password' }, 400);
    }

    await deleteAccount(me);
    return c.json({ ok: true });
  }
);
