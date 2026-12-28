import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';

import { auth } from '../auth';
import type { AppEnv } from '../context';
import { db } from '../db';
import { account, user } from '../db/schema';
import { revokeApple } from '../lib/apple';
import { findLinked, readProof, tokensFor } from '../lib/identity';
import { listMethods } from './shared';

/** The ways a person can sign in: see them, add one, remove one (never the last). */
export const signInMethods = new Hono<AppEnv>();

const PROVIDER_OF: Record<string, string> = { password: 'credential', apple: 'apple', google: 'google' };

signInMethods.get('/', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);
  return c.json({ methods: await listMethods(me) });
});

signInMethods.post('/social', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);

  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: 'A valid JSON body is required.' }, 400);
  const identity = await readProof(body);
  if ('status' in identity) {
    return c.json({ error: identity.error, code: identity.code }, identity.status);
  }

  const usedByOther = () =>
    c.json({ error: 'Someone else already signs in with that.', code: 'already_used' }, 409);
  const linked = await findLinked(identity);
  if (linked) {
    if (linked.userId !== me.id) return usedByOther();
    return c.json({ methods: await listMethods(me) });
  }
  if ((await listMethods(me)).some((m) => m.method === identity.provider)) {
    return c.json({ error: 'You already have one of those.', code: 'already_added' }, 409);
  }

  const tokens = await tokensFor(identity);
  if ('status' in tokens) return c.json({ error: tokens.error, code: tokens.code }, tokens.status);

  const added = await db.transaction(async (tx) => {
    const rows = await tx
      .insert(account)
      .values({
        id: randomUUID(),
        userId: me.id,
        providerId: identity.provider,
        accountId: identity.sub,
        ...tokens,
        updatedAt: new Date(),
      })
      // One identity, one person: the unique index decides a race.
      .onConflictDoNothing()
      .returning({ id: account.id });
    if (rows.length > 0 && identity.emailVerified && identity.email === me.email.toLowerCase()) {
      await tx.update(user).set({ emailVerified: true }).where(eq(user.id, me.id));
    }
    return rows.length > 0;
  });
  if (!added) return usedByOther();
  await identity.spend();
  return c.json({ methods: await listMethods(me) });
});

signInMethods.post('/password', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);

  const body = await c.req.json<{ newPassword?: unknown }>().catch(() => null);
  const { password } = await auth.$context;
  const { minPasswordLength, maxPasswordLength } = password.config;
  const next = body?.newPassword;
  if (typeof next !== 'string' || next.length < minPasswordLength || next.length > maxPasswordLength) {
    return c.json({ error: `Passwords are at least ${minPasswordLength} characters.` }, 400);
  }

  const rows = await db
    .insert(account)
    .values({
      id: randomUUID(),
      userId: me.id,
      providerId: 'credential',
      // Better Auth's own shape; with the unique index it also means one password each.
      accountId: me.id,
      password: await password.hash(next),
      updatedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning({ id: account.id });
  if (rows.length === 0) {
    return c.json({ error: 'You already have a password.', code: 'already_added' }, 409);
  }
  return c.json({ methods: await listMethods(me) });
});

signInMethods.delete('/:method', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);

  const providerId = PROVIDER_OF[c.req.param('method')];
  if (!providerId) return c.json({ error: 'Not found' }, 404);

  const result = await db.transaction(async (tx) => {
    // Lock the person, so two removals at once can't take the last two ways in.
    await tx.select({ id: user.id }).from(user).where(eq(user.id, me.id)).for('update');
    const mine = await tx.select().from(account).where(eq(account.userId, me.id));
    const row = mine.find((a) => a.providerId === providerId);
    if (!row) return 'missing' as const;
    if (mine.length === 1) return 'last' as const;
    await tx.delete(account).where(and(eq(account.id, row.id), eq(account.userId, me.id)));
    return row;
  });
  if (result === 'missing') return c.json({ error: 'Not found' }, 404);
  if (result === 'last') {
    return c.json({ error: 'That is your only way in.', code: 'last_method' }, 409);
  }
  if (providerId === 'apple') await revokeApple(result);
  return c.json({ methods: await listMethods(me) });
});
