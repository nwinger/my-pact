import { createHash, randomUUID } from 'node:crypto';

import { eq, like } from 'drizzle-orm';
import { decodeJwt, decodeProtectedHeader } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from '../db';
import { account, checkIns, friendships, pacts, requestLimits, session, user } from '../db/schema';
import { env } from '../env';
import { addDaysToKey, todayInTimezone } from '../lib/dates';
import { outbox } from '../lib/mailer';
import { api } from '../test/harness';
import { fakeProviders, idToken } from '../test/social-tokens';

// No session mocks here: every call goes through Better Auth with a real token.

type Wire = Record<string, any>;
const today = todayInTimezone('UTC');
const domain = `${randomUUID()}.example.test`;
const address = (name: string) => `${name.toLowerCase()}@${domain}`;
const PASSWORD = 'secret-1';

let providers: ReturnType<typeof fakeProviders>;

async function call(method: string, path: string, body?: unknown, token?: string) {
  const { res, status, json } = await api(path, { method, body, token });
  const parsed = await json<Wire>().catch(() => ({}) as Wire);
  return { status, body: parsed, token: res.headers.get('set-auth-token') ?? '', res };
}
async function signUp(name: string) {
  const r = await call('POST', '/auth/sign-up/email', { name, email: address(name), password: PASSWORD, timezone: 'UTC' });
  expect(r.status).toBe(200);
  return { token: r.token, id: r.body.user.id as string };
}
async function applePerson(name: string, over: Wire = {}) {
  const nonce = 'raw-nonce';
  return {
    provider: 'apple',
    idToken: await idToken('apple', {
      sub: `apple-${name}-${domain}`,
      email: address(name),
      nonce: createHash('sha256').update(nonce).digest('hex'),
    }),
    nonce,
    authorizationCode: 'code-1',
    ...over,
  };
}
async function googlePerson(name: string, claims: Wire = {}, options = {}) {
  return {
    provider: 'google',
    idToken: await idToken('google', { sub: `google-${name}-${domain}`, email: address(name), given_name: name, ...claims }, options),
  };
}
const signIn = (proof: unknown) => call('POST', '/social/sign-in', proof);

beforeEach(() => {
  providers = fakeProviders();
  outbox.length = 0;
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await db.delete(user).where(like(user.email, `%@${domain}`));
  await db.delete(user).where(like(user.email, 'deleted-%@mypact.invalid'));
  await db.delete(requestLimits);
});

describe('email and password', () => {
  it('signs up with a real session, a tidy name and a colour', async () => {
    const r = await call('POST', '/auth/sign-up/email', { name: '  Mira   Holm ', email: address('mira'), password: PASSWORD });
    const me = await call('GET', '/users/me', undefined, r.token);
    expect(me.body).toMatchObject({ username: 'Mira Holm', signInMethods: ['password'], needsName: false });
    for (const name of ['', 'Al', 'deleted']) {
      expect((await call('POST', '/auth/sign-up/email', { name, email: address('bad'), password: PASSWORD })).status, name).toBe(400);
    }
  });

  it('keeps a session for 90 days', async () => {
    const { id } = await signUp('Mira');
    const [row] = await db.select().from(session).where(eq(session.userId, id));
    expect(Math.round((row.expiresAt.getTime() - Date.now()) / 86_400_000)).toBe(90);
  });

  it('resets a password through the mail, once, and signs out everywhere', async () => {
    const mira = await signUp('Mira');
    expect((await call('POST', '/auth/request-password-reset', { email: address('mira') })).status).toBe(200);
    expect(outbox).toHaveLength(1);
    const link = new URL(outbox[0].text.match(/http\S+/)![0]);
    const page = await api(link.pathname.replace(/^\/api/, '') + link.search);
    const token = (await page.res.text()).match(/mypact:\/\/reset-password\?token=([\w-]+)/)![1];

    expect((await call('POST', '/auth/reset-password', { token, newPassword: 'short' })).status).toBe(400);
    expect((await call('POST', '/auth/reset-password', { token, newPassword: 'better-2' })).status).toBe(200);
    expect((await call('POST', '/auth/reset-password', { token, newPassword: 'better-3' })).status).toBe(400);
    expect((await call('GET', '/users/me', undefined, mira.token)).status).toBe(401);
    expect((await call('POST', '/auth/sign-in/email', { email: address('mira'), password: PASSWORD })).status).toBe(401);
    expect((await call('POST', '/auth/sign-in/email', { email: address('mira'), password: 'better-2' })).status).toBe(200);
  });

  it('answers the same for an unknown address, and sends nothing', async () => {
    await signUp('Mira');
    const known = await call('POST', '/auth/request-password-reset', { email: address('mira') });
    outbox.length = 0;
    const unknown = await call('POST', '/auth/request-password-reset', { email: address('nobody') });
    expect(unknown.body).toEqual(known.body);
    expect(outbox).toEqual([]);
  });

  it('points someone without a password to Apple or Google', async () => {
    await signIn(await googlePerson('Mira'));
    await call('POST', '/auth/request-password-reset', { email: address('mira') });
    expect(outbox[0].text).toContain('Continue with Google');
    expect(outbox[0].text).not.toContain('token=');
  });

  it('puts nothing but a token into the reset page', async () => {
    expect((await api('/open/reset-password?token="><script>alert(1)</script>')).status).toBe(400);
  });
});

describe('Apple and Google', () => {
  it('make an account the first time, and find it again', async () => {
    const first = await signIn(await applePerson('Mira', { name: { firstName: 'Mira', lastName: 'Holm' } }));
    expect(first.status).toBe(200);
    expect(first.body.user).toMatchObject({ username: 'Mira', signInMethods: ['apple'], needsName: false });
    expect((await call('GET', '/users/me', undefined, first.token)).body.id).toBe(first.body.user.id);
    const again = await signIn(await applePerson('Mira'));
    expect(again.body.user).toMatchObject({ id: first.body.user.id, username: 'Mira' });

    const [row] = await db.select().from(account).where(eq(account.userId, first.body.user.id));
    expect(row.refreshToken).toBe('apple-refresh');
    const secret = providers.calls[0].form.client_secret;
    expect(decodeProtectedHeader(secret)).toMatchObject({ alg: 'ES256', kid: 'KEY1234567' });
    expect(decodeJwt(secret)).toMatchObject({ iss: 'TEAM123456', sub: 'app.test.pact', aud: 'https://appleid.apple.com' });
  });

  it('ask for a name when the provider gives none', async () => {
    const r = await signIn(await applePerson('Mira'));
    expect(r.body.user).toMatchObject({ username: '', needsName: true });
    const named = await call('PATCH', '/users/me', { username: 'Mira' }, r.token);
    expect(named.body).toMatchObject({ username: 'Mira', needsName: false });
  });

  it('refuse tokens that are for another app, too old, forged, or replayed with another nonce', async () => {
    const hour = Math.floor(Date.now() / 1000) - 2 * 3600;
    const good = await googlePerson('Mira');
    const [head, , signature] = good.idToken.split('.');
    const payload = Buffer.from(JSON.stringify({ ...decodeJwt(good.idToken), sub: 'someone-else' })).toString('base64url');
    for (const proof of [
      await googlePerson('Mira', {}, { audience: 'another-app' }),
      await googlePerson('Mira', {}, { issuedAt: hour }),
      { ...good, idToken: `${head}.${payload}.${signature}` },
      { ...good, idToken: 'garbage' },
      { ...good, provider: 'apple', nonce: 'x', authorizationCode: 'y' },
      await applePerson('Mira', { nonce: 'another' }),
    ]) {
      expect((await signIn(proof)).body.code).toBe('invalid_token');
    }
    expect((await signIn(await applePerson('Mira', { nonce: undefined }))).status).toBe(400);
    expect((await signIn({ provider: 'facebook' })).status).toBe(400);
  });

  it('make nothing when Apple refuses the code', async () => {
    providers.state.appleDown = true;
    const r = await signIn(await applePerson('Mira'));
    expect([r.status, r.body.code]).toEqual([502, 'provider_failed']);
    expect(await db.select().from(user).where(eq(user.email, address('mira')))).toEqual([]);
  });

  it('never slip into a password account: the password comes first, then the same proof adds it', async () => {
    const mira = await signUp('Mira');
    const proof = await applePerson('Mira');
    const refused = await signIn(proof);
    expect(refused).toMatchObject({ status: 409, body: { code: 'account_exists', email: address('mira') } });
    expect(refused.token).toBe('');
    expect(providers.calls).toEqual([]); // the code is still good

    expect((await call('POST', '/sign-in-methods/social', proof, mira.token)).body.methods).toEqual([
      { method: 'password', email: address('mira') },
      { method: 'apple', email: address('mira') },
    ]);
    expect((await signIn(await applePerson('Mira'))).body.user.id).toBe(mira.id);
  });

  it('join by themselves when both have confirmed the address', async () => {
    const google = await signIn(await googlePerson('Mira'));
    expect((await signIn(await applePerson('Mira'))).body.user.id).toBe(google.body.user.id);
  });

  it('leave Better Auth’s own doors shut', async () => {
    const { token } = await signUp('Mira');
    for (const path of ['/auth/sign-in/social', '/auth/link-social', '/auth/unlink-account', '/auth/delete-user']) {
      expect((await call('POST', path, { provider: 'google' }, token)).status, path).toBe(404);
    }
  });
});

describe('ways to sign in', () => {
  it('can be added with another address, but belong to one person', async () => {
    const mira = await signUp('Mira');
    const ida = await signUp('Ida');
    const proof = await googlePerson('Work');
    expect((await call('POST', '/sign-in-methods/social', proof, mira.token)).status).toBe(200);
    expect((await call('POST', '/sign-in-methods/social', proof, mira.token)).status).toBe(200);
    expect((await call('POST', '/sign-in-methods/social', proof, ida.token)).body.code).toBe('already_used');
    expect((await call('POST', '/sign-in-methods/social', await googlePerson('Other'), mira.token)).body.code).toBe('already_added');
    expect((await signIn(proof)).body.user.id).toBe(mira.id);
  });

  it('can be removed, but never the last', async () => {
    const { token } = await signIn(await applePerson('Mira'));
    expect((await call('DELETE', '/sign-in-methods/apple', undefined, token)).body.code).toBe('last_method');
    expect((await call('POST', '/sign-in-methods/password', { newPassword: 'short' }, token)).status).toBe(400);
    expect((await call('POST', '/sign-in-methods/password', { newPassword: PASSWORD }, token)).status).toBe(200);
    expect((await call('POST', '/sign-in-methods/password', { newPassword: 'other-9' }, token)).body.code).toBe('already_added');
    const both = await Promise.all(['apple', 'password'].map((m) => call('DELETE', `/sign-in-methods/${m}`, undefined, token)));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('tell Apple when Apple is removed', async () => {
    const { token } = await signIn(await applePerson('Mira'));
    await call('POST', '/sign-in-methods/password', { newPassword: PASSWORD }, token);
    await call('DELETE', '/sign-in-methods/apple', undefined, token);
    expect(providers.calls.at(-1)).toMatchObject({ path: '/auth/revoke', form: { token: 'apple-refresh', client_id: 'app.test.pact' } });
    expect((await call('POST', '/auth/sign-in/email', { email: address('mira'), password: PASSWORD })).status).toBe(200);
  });
});

describe('Apple on Android', () => {
  const verifier = 'v'.repeat(43);
  const challenge = createHash('sha256').update(verifier).digest('base64url');

  async function throughTheBrowser(over: Wire = {}) {
    const start = await api(`/social/apple/start?challenge=${challenge}`);
    expect(start.status).toBe(302);
    const query = new URL(start.res.headers.get('location')!).searchParams;
    const form = new URLSearchParams({
      state: query.get('state')!,
      code: 'web-code',
      id_token: await idToken('apple', { sub: `apple-Mira-${domain}`, email: address('mira'), nonce: query.get('nonce') }, { audience: 'app.test.pact.web' }),
      user: JSON.stringify({ name: { firstName: 'Mira', lastName: 'Holm' } }),
      ...over,
    });
    const { app } = await import('../app');
    const res = await app.request('/api/social/apple/callback', {
      method: 'POST',
      body: form.toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    expect(res.status).toBe(303);
    return new URL(res.headers.get('location')!).searchParams;
  }

  it('comes back with a grant that works once, for the app that asked', async () => {
    const grant = (await throughTheBrowser()).get('grant');
    expect((await signIn({ provider: 'apple', grant, verifier: 'w'.repeat(43) })).body.code).toBe('invalid_token');
    const r = await signIn({ provider: 'apple', grant, verifier });
    expect(r.body.user).toMatchObject({ username: 'Mira', signInMethods: ['apple'] });
    expect(providers.calls[0].form).toMatchObject({
      code: 'web-code',
      client_id: 'app.test.pact.web',
      redirect_uri: `${env.baseUrl}/api/social/apple/callback`,
    });
    expect((await signIn({ provider: 'apple', grant, verifier })).body.code).toBe('invalid_token');
  });

  it('can use the grant again after "you already have an account"', async () => {
    const mira = await signUp('Mira');
    const proof = { provider: 'apple', grant: (await throughTheBrowser()).get('grant'), verifier };
    expect((await signIn(proof)).body.code).toBe('account_exists');
    expect((await call('POST', '/sign-in-methods/social', proof, mira.token)).status).toBe(200);
  });

  it('sends back an error when it was cancelled or tampered with', async () => {
    expect((await throughTheBrowser({ error: 'user_cancelled_authorize' })).get('error')).toBe('cancelled');
    expect((await throughTheBrowser({ state: 'made-up' })).get('error')).toBe('failed');
    expect((await throughTheBrowser({ id_token: await idToken('apple', { sub: 'x', email: 'x@y.z', nonce: 'old' }, { audience: 'app.test.pact.web' }) })).get('error')).toBe('failed');
    expect((await api('/social/apple/start?challenge=short')).status).toBe(400);
  });
});

describe('deleting the account', () => {
  async function friends() {
    const alex = await signUp('Alex');
    const mira = await signUp('Mira');
    await db.insert(friendships).values({ requesterId: alex.id, addresseeId: mira.id, status: 'accepted' });
    return { alex, mira };
  }
  const pactOf = async (creatorUserId: string, keeperUserId: string, over: Partial<typeof pacts.$inferInsert> = {}) =>
    (await db.insert(pacts).values({ creatorUserId, keeperUserId, title: 'Run', type: 'frequency', startDate: today, endDate: addDaysToKey(today, 9), daysOfWeek: [0, 1, 2, 3, 4, 5, 6], ...over }).returning())[0];

  it('ends the pacts, erases the person, and lets friends see it', async () => {
    const { alex, mira } = await friends();
    const mutualPactId = randomUUID();
    const mine = await pactOf(alex.id, mira.id, { title: 'Swim', isMutual: true, mutualPactId });
    const twin = await pactOf(mira.id, alex.id, { title: 'Swim', isMutual: true, mutualPactId });
    const held = await pactOf(mira.id, alex.id, { title: 'No phone in bed' });
    const done = await pactOf(mira.id, alex.id, { title: 'Cold showers', status: 'completed' });
    await db.insert(checkIns).values([mine, held].map((p) => ({ pactId: p.id, userId: p.creatorUserId, date: today, status: 'completed' as const, timezone: 'UTC' })));

    expect((await call('POST', '/users/me/delete', { password: PASSWORD }, alex.token)).status).toBe(200);
    expect((await call('GET', '/users/me', undefined, alex.token)).status).toBe(401);

    const list = (await call('GET', '/pacts', undefined, mira.token)).body;
    const status = Object.fromEntries(list.pacts.map((p: Wire) => [p.id, p.status]));
    expect(status).toEqual({ [twin.id]: 'cancelled', [held.id]: 'cancelled', [done.id]: 'completed' });
    expect(list.checkIns).toHaveLength(1);
    expect(list.counterparts).toMatchObject([{ id: alex.id, username: 'deleted', email: '', deleted: true }]);
    expect((await call('GET', '/friends', undefined, mira.token)).body.friends).toEqual([]);
    const [news] = (await call('GET', '/notifications', undefined, mira.token)).body.notifications;
    expect(news).toMatchObject({ type: 'friend_left', title: 'Alex left Pact' });
    expect(news.data.titles.sort()).toEqual(['No phone in bed', 'Swim']);

    expect(await db.select().from(pacts).where(eq(pacts.creatorUserId, alex.id))).toEqual([]);
    expect(await db.select().from(account).where(eq(account.userId, alex.id))).toEqual([]);
    const [shell] = await db.select().from(user).where(eq(user.id, alex.id));
    expect(shell).toMatchObject({ name: 'deleted', email: `deleted-${alex.id}@mypact.invalid` });
    expect((await signUp('Alex')).id).not.toBe(alex.id);
  });

  it('needs the right password, five tries an hour', async () => {
    const { token, id } = await signUp('Alex');
    for (let i = 0; i < 5; i++) {
      expect((await call('POST', '/users/me/delete', { password: 'wrong-1' }, token)).body.code).toBe('wrong_password');
    }
    const blocked = await call('POST', '/users/me/delete', { password: PASSWORD }, token);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.res.headers.get('retry-after'))).toBeGreaterThan(3500);
    expect((await call('GET', '/users/me', undefined, token)).body.id).toBe(id);
    await db.update(requestLimits).set({ windowStart: new Date(Date.now() - 3_601_000) });
    expect((await call('POST', '/users/me/delete', { password: PASSWORD }, token)).status).toBe(200);
  });

  it('takes a fresh proof from Apple instead, and tells Apple to forget us', async () => {
    const { token } = await signIn(await applePerson('Alex'));
    const refuse = async (body: unknown) => (await call('POST', '/users/me/delete', body, token)).body.code;
    expect(await refuse({ password: 'x' })).toBe('proof_required');
    expect(await refuse(await applePerson('Mira'))).toBe('wrong_account');
    const old = await idToken('apple', { sub: `apple-Alex-${domain}`, email: address('alex'), nonce: 'raw-nonce' }, { issuedAt: Math.floor(Date.now() / 1000) - 1200 });
    expect(await refuse(await applePerson('Alex', { idToken: old }))).toBe('invalid_token');

    expect((await call('POST', '/users/me/delete', await applePerson('Alex'), token)).status).toBe(200);
    expect(providers.calls.at(-1)).toMatchObject({ path: '/auth/revoke', form: { token: 'apple-refresh' } });
    expect((await signIn(await applePerson('Alex'))).body.user.needsName).toBe(true);
  });

  it('goes through even when Apple does not answer', async () => {
    const { token } = await signIn(await applePerson('Alex'));
    const proof = await applePerson('Alex');
    providers.state.appleDown = true;
    expect((await call('POST', '/users/me/delete', proof, token)).status).toBe(200);
  });
});

describe('GET /features', () => {
  it('lists what is set up, without a session', async () => {
    const { body } = await call('GET', '/features');
    expect(body.features).toEqual(expect.arrayContaining(['once', 'password_reset', 'apple', 'apple_web', 'google']));
  });
});
