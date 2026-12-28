import { createPublicKey, randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { jwtVerify } from 'jose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from '../db';
import { friendships, notifications, pacts, pushDevices, user } from '../db/schema';
import { env } from '../env';
import { hosts } from '../lib/apns';
import { addDaysToKey, todayInTimezone } from '../lib/dates';
import { LAST_DAY, compose, deliver } from '../lib/push';
import { fakeApplePush } from '../test/fake-apple-push';
import { api, asAnon, asUser, cleanupCreated, seedPhone, seedUser, trackFriendship, trackPact } from '../test/harness';

type UserRow = typeof user.$inferSelect;
type Row = typeof notifications.$inferSelect;

const today = todayInTimezone('UTC');
const TOKEN = 'AB'.repeat(32);
let apple: Awaited<ReturnType<typeof fakeApplePush>>;

beforeAll(async () => {
  apple = await fakeApplePush();
});
afterAll(() => apple.close());
beforeEach(() => {
  apple.received.length = 0;
  apple.answers.clear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupCreated();
});

async function call(as: UserRow, method: string, path: string, body?: unknown) {
  asUser(as);
  const { status, json } = await api(path, { method, body });
  return { status, body: await json<Record<string, any>>() };
}
async function pair(keeper: Partial<UserRow> = {}) {
  const alex = await seedUser({ name: 'Alex' });
  const mira = await seedUser({ name: 'Mira', ...keeper });
  const [bond] = await db
    .insert(friendships)
    .values({ requesterId: alex.id, addresseeId: mira.id, status: 'accepted' })
    .returning();
  trackFriendship(bond.id);
  return { alex, mira };
}
async function seedPact(alex: UserRow, mira: UserRow, over: Partial<typeof pacts.$inferInsert> = {}) {
  const [row] = await db
    .insert(pacts)
    .values({
      creatorUserId: alex.id,
      keeperUserId: mira.id,
      title: 'Run',
      type: 'frequency',
      startDate: today,
      endDate: addDaysToKey(today, 29),
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      ...over,
    })
    .returning();
  trackPact(row.id);
  return row;
}
async function seedRow(to: UserRow, over: Partial<typeof notifications.$inferInsert> = {}): Promise<Row> {
  const [row] = await db
    .insert(notifications)
    .values({ userId: to.id, type: 'friend_accepted', title: 'Alex said yes', body: 'Now you can.', ...over })
    .returning();
  return row;
}
const reload = async (row: Row) =>
  (await db.select().from(notifications).where(eq(notifications.id, row.id)))[0];
const devicesOf = (token: string) => db.select().from(pushDevices).where(eq(pushDevices.token, token));
const sentTo = (token: string) => apple.received.filter((p) => p.token === token);
const ago = (ms: number) => new Date(Date.now() - ms);

describe('PUT /push/device', () => {
  it('needs a session, and a token that can be one', async () => {
    asAnon();
    const body = { platform: 'ios', token: TOKEN };
    expect((await api('/push/device', { method: 'PUT', body })).status).toBe(401);
    const alex = await seedUser();
    for (const wrong of [
      {},
      { ...body, platform: 'android' },
      { ...body, token: '../../x' },
      { ...body, token: 'abc' },
      { ...body, environment: 'test' },
    ]) {
      expect((await call(alex, 'PUT', '/push/device', wrong)).status).toBe(400);
    }
  });

  it('keeps one token per session, and moves a phone to whoever signs in on it', async () => {
    const { alex, mira } = await pair();
    const old = await seedPhone(alex);
    await seedPhone(mira);
    expect((await call(alex, 'PUT', '/push/device', { platform: 'ios', token: TOKEN, environment: 'sandbox' })).body).toEqual({ ok: true });
    expect(await devicesOf(old)).toEqual([]);
    expect(await devicesOf(TOKEN.toLowerCase())).toMatchObject([{ sessionId: `test-session-${alex.id}`, environment: 'sandbox' }]);

    await call(mira, 'PUT', '/push/device', { platform: 'ios', token: TOKEN });
    expect(await devicesOf(TOKEN.toLowerCase())).toMatchObject([{ sessionId: `test-session-${mira.id}`, environment: 'production' }]);
  });

  it('forgets the phone when the person signs out', async () => {
    const email = `${randomUUID()}@example.test`;
    const signUp = await api('/auth/sign-up/email', { method: 'POST', body: { name: 'Alex', email, password: 'secret-1' } });
    const token = signUp.res.headers.get('set-auth-token')!;
    const phone = 'cd'.repeat(32);
    expect((await api('/push/device', { method: 'PUT', token, body: { platform: 'ios', token: phone } })).status).toBe(200);
    expect(await devicesOf(phone)).toHaveLength(1);
    expect((await api('/auth/sign-out', { method: 'POST', token, body: {} })).status).toBe(200);
    expect(await devicesOf(phone)).toEqual([]);
    await db.delete(user).where(eq(user.email, email));
  });

  it('says so when push is not set up', async () => {
    const alex = await seedUser();
    const { dev, applePush } = env;
    try {
      Object.assign(env, { dev: false, applePush: null });
      const { status, body } = await call(alex, 'PUT', '/push/device', { platform: 'ios', token: TOKEN });
      expect([status, body.code]).toEqual([503, 'push_unavailable']);
      expect((await call(alex, 'GET', '/features')).body.features).not.toContain('push');
      const row = await seedRow(alex);
      await deliver();
      expect((await reload(row)).pushedAt).toBeNull();
    } finally {
      Object.assign(env, { dev, applePush });
    }
    expect((await call(alex, 'GET', '/features')).body.features).toContain('push');
  });
});

describe('a push', () => {
  it('goes to every phone of the friend, before the answer to the one who did it', async () => {
    const { alex, mira } = await pair();
    const mine = await seedPhone(alex);
    const phone = await seedPhone(mira);
    const other = await seedPhone(mira, { sessionId: `other-${mira.id}`, environment: 'sandbox' });
    const expired = await seedPhone(mira, { sessionId: `expired-${mira.id}`, expiresAt: ago(1000) });
    const read = await seedRow(mira, { readAt: new Date() });
    await seedRow(mira, { sentAt: ago(2 * LAST_DAY) });

    const made = await call(alex, 'POST', '/pacts', {
      keeperUserId: mira.id, title: 'Run', type: 'frequency', durationDays: 30, daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    });
    expect(made.status).toBe(201);
    trackPact(made.body.pact.id);

    expect(sentTo(mine)).toEqual([]);
    expect(sentTo(expired)).toEqual([]);
    expect(sentTo(other)).toHaveLength(1);
    expect(sentTo(other)[0].headers[':authority']).toContain('localhost');
    const [row] = (await db.select().from(notifications).where(eq(notifications.pactId, made.body.pact.id)));
    expect(row.pushedAt).not.toBeNull();
    const [push, ...more] = sentTo(phone);
    expect(more).toEqual([]);
    expect(push.payload).toMatchObject({
      aps: { alert: { title: row.title, body: row.body }, badge: 2, 'thread-id': row.pactId },
      id: row.id, type: row.type, pactId: row.pactId, friendId: alex.id,
    });
    expect(push.headers).toMatchObject({
      ':method': 'POST',
      'apns-topic': 'app.test.pact',
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-collapse-id': row.id,
    });
    const jwt = String(push.headers.authorization).replace('bearer ', '');
    const { payload, protectedHeader } = await jwtVerify(jwt, createPublicKey(env.applePush!.privateKey));
    expect([payload.iss, protectedHeader.kid, protectedHeader.alg]).toEqual(['TEAM123456', 'PUSH123456', 'ES256']);
    expect((await reload(read)).pushedAt).toBeNull();
  });

  it('is sent once, also when two runs find the row at the same time', async () => {
    const mira = await seedUser();
    const phone = await seedPhone(mira);
    await seedRow(mira);
    await Promise.all([deliver(), deliver(), deliver()]);
    expect(sentTo(phone)).toHaveLength(1);
  });

  it('is not sent for news from before the phone was there', async () => {
    const mira = await seedUser();
    await seedRow(mira);
    await deliver();
    const phone = await seedPhone(mira);
    await deliver(LAST_DAY);
    expect(sentTo(phone)).toEqual([]);
  });

  it('forgets a phone that Apple says is gone, but not one that Apple refuses for another reason', async () => {
    const mira = await seedUser();
    const phones = await Promise.all(['a', 'b', 'c', 'd'].map((s) => seedPhone(mira, { sessionId: `${s}-${mira.id}` })));
    const [gone, never, ours, good] = phones;
    apple.answers.set(gone, { status: 410, reason: 'Unregistered' });
    apple.answers.set(never, { status: 400, reason: 'BadDeviceToken' });
    apple.answers.set(ours, { status: 400, reason: 'DeviceTokenNotForTopic' });
    const row = await seedRow(mira);
    await deliver();
    expect((await Promise.all(phones.map(devicesOf))).map((d) => d.length)).toEqual([0, 0, 1, 1]);
    expect(sentTo(good)).toHaveLength(1);
    expect((await reload(row)).pushedAt).not.toBeNull();
  });

  it('that failed never breaks the request, and the cron tries again', async () => {
    const { alex, mira } = await pair();
    const phone = await seedPhone(mira);
    const pact = await seedPact(alex, mira);
    const { production } = hosts;
    hosts.production = 'http://127.0.0.1:1';
    const missed = await call(alex, 'POST', `/pacts/${pact.id}/check-ins`, { date: today, status: 'failed' });
    hosts.production = production;
    expect(missed.status).toBe(201);
    expect(sentTo(phone)).toEqual([]);

    apple.answers.set(phone, { status: 503, reason: 'ServiceUnavailable' });
    const red = await api('/cron/sweep', { token: env.cronSecret });
    expect([red.status, (await red.json<any>()).unpushed]).toEqual([500, 1]);
    apple.answers.clear();
    const green = await api('/cron/sweep', { token: env.cronSecret });
    expect([green.status, (await green.json<any>()).pushed]).toEqual([200, 1]);
    await api('/cron/sweep', { token: env.cronSecret });
    expect(sentTo(phone)).toHaveLength(2);
    expect(new Set(sentTo(phone).map((p) => p.headers['apns-collapse-id'])).size).toBe(1);
  });
});

describe('news of a miss', () => {
  it('reaches the friend from the cron, without anyone opening the app', async () => {
    const { alex, mira } = await pair();
    const phone = await seedPhone(mira);
    await seedPact(alex, mira, { startDate: addDaysToKey(today, -2) });
    await api('/cron/sweep', { token: env.cronSecret });
    expect(sentTo(phone).map((p) => p.payload.type)).toEqual(['pact_breach']);
  });

  it('waits for the friend’s own reminder when they asked for that', async () => {
    const { alex, mira } = await pair({ missNotice: 'reminder', notificationTime: '12:00' });
    const phone = await seedPhone(mira);
    const pact = await seedPact(alex, mira);
    await call(alex, 'POST', `/pacts/${pact.id}/check-ins`, { date: today, status: 'failed' });
    await api('/cron/sweep', { token: env.cronSecret });
    expect(sentTo(phone)).toEqual([]);

    await db.update(notifications).set({ sentAt: ago(10 * 60_000) }).where(eq(notifications.userId, mira.id));
    await api('/cron/sweep', { token: env.cronSecret });
    expect(sentTo(phone).map((p) => p.payload.type)).toEqual(['pact_breach']);
  });
});

describe('the shape of a push', () => {
  const row = (over: Partial<Row> = {}): Row => ({
    id: randomUUID(), userId: 'mira', type: 'pact_breach', title: 'Alex missed a day', body: 'Run', data: {},
    sentAt: new Date('2027-03-01T23:35:00Z'), readAt: null, pushedAt: null, pactId: null, friendId: null, deletedAt: null,
    ...over,
  });
  const oslo = { userId: 'mira', token: 'ab', environment: 'production', timezone: 'Europe/Oslo', missNotice: 'now' } as const;
  const aps = (r: Row, phone: Parameters<typeof compose>[1], at: string) =>
    compose(r, phone, 1, new Date(at)).payload.aps as Record<string, unknown>;

  it('makes no sound at night, where the friend is', () => {
    for (const night of ['2027-03-01T21:00:00Z', '2027-03-01T23:35:00Z', '2027-03-02T05:59:00Z']) {
      expect(aps(row(), oslo, night)).toMatchObject({ 'interruption-level': 'passive' });
      expect(aps(row(), oslo, night)).not.toHaveProperty('sound');
    }
    for (const daytime of ['2027-03-01T20:59:00Z', '2027-03-02T06:00:00Z']) {
      expect(aps(row(), oslo, daytime)).toMatchObject({ 'interruption-level': 'active', sound: 'default' });
    }
    expect(aps(row(), { ...oslo, timezone: 'Pacific/Auckland' }, '2027-03-01T23:35:00Z')).toHaveProperty('sound');
  });

  it('but does when the friend chose the time, or when it is about today', () => {
    expect(aps(row(), { ...oslo, missNotice: 'reminder' }, '2027-03-02T05:00:00Z')).toHaveProperty('sound');
    expect(aps(row({ type: 'nudge' }), oslo, '2027-03-01T21:30:00Z')).toHaveProperty('sound');
  });

  it('gives up on a nudge when the day is over', () => {
    const nudge = row({ type: 'nudge', sentAt: new Date('2027-03-01T20:00:00Z') });
    const now = new Date('2027-03-01T20:00:01Z');
    expect(compose(nudge, oslo, 1, now).expiresAt.toISOString()).toBe('2027-03-01T23:00:00.000Z');
    expect(compose(row(), oslo, 1, now).expiresAt.toISOString()).toBe('2027-03-08T20:00:01.000Z');
  });

  it('stays under Apple’s 4 KB however long the text is', () => {
    const { payload } = compose(row({ body: '🏃'.repeat(5000) }), oslo, 1, new Date());
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThan(4096);
  });
});
