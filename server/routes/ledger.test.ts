import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { db } from '../db';
import { checkIns, friendships, notifications, pacts, user } from '../db/schema';
import { env } from '../env';
import { addDaysToKey, todayInTimezone } from '../lib/dates';
import { sweepFor } from '../lib/sweep';
import { api, asUser, cleanupCreated, seedUser, trackFriendship, trackPact } from '../test/harness';

type UserRow = typeof user.$inferSelect;
type PactRow = typeof pacts.$inferSelect;
type Wire = Record<string, any>;

const today = todayInTimezone('UTC');
const ago = (days: number) => addDaysToKey(today, -days);
const ALL = [0, 1, 2, 3, 4, 5, 6];

async function pair(creator: Partial<UserRow> = {}, keeper: Partial<UserRow> = {}) {
  const alex = await seedUser({ name: 'Alex', ...creator });
  const mira = await seedUser({ name: 'Mira', ...keeper });
  const [bond] = await db
    .insert(friendships)
    .values({ requesterId: alex.id, addresseeId: mira.id, status: 'accepted' })
    .returning();
  trackFriendship(bond.id);
  return { alex, mira };
}

async function seedPact(alex: UserRow, mira: UserRow, over: Partial<PactRow> = {}) {
  const [row] = await db
    .insert(pacts)
    .values({
      creatorUserId: alex.id,
      keeperUserId: mira.id,
      title: 'Run',
      type: 'frequency',
      startDate: today,
      endDate: addDaysToKey(today, 29),
      daysOfWeek: ALL,
      ...over,
    })
    .returning();
  trackPact(row.id);
  return row;
}

async function call(as: UserRow, method: string, path: string, body?: unknown) {
  asUser(as);
  const { status, json } = await api(path, { method, body });
  return { status, body: await json<Wire>() };
}
const checkIn = (as: UserRow, pact: { id: string }, body: unknown) =>
  call(as, 'POST', `/pacts/${pact.id}/check-ins`, body);
const inbox = async (as: UserRow): Promise<Wire[]> => (await call(as, 'GET', '/notifications')).body.notifications;
const types = async (as: UserRow) => (await inbox(as)).map((n) => n.type);
const create = async (as: UserRow, body: Wire) => {
  const made = await call(as, 'POST', '/pacts', body);
  if (made.status === 201) trackPact(made.body.pact.id);
  return made;
};

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupCreated();
});

describe('the shapes a pact can have', () => {
  it('runs without an end, to a chosen day, and past a year', async () => {
    const { alex, mira } = await pair();
    const base = { title: 'Read', type: 'frequency', daysOfWeek: ALL, keeperUserId: mira.id };
    expect((await create(alex, { ...base, endDate: null })).body.pact.endDate).toBeNull();
    const chosen = addDaysToKey(today, 700);
    expect((await create(alex, { ...base, endDate: chosen })).body.pact.endDate).toBe(chosen);
    expect((await create(alex, { ...base, endDate: today })).status).toBe(201);
  });

  it('refuses weekdays that never come before the last day', async () => {
    const { alex, mira } = await pair();
    const tomorrow = new Date(`${addDaysToKey(today, 1)}T00:00:00Z`).getUTCDay();
    const { status } = await create(alex, {
      title: 'Read', type: 'frequency', daysOfWeek: [tomorrow], keeperUserId: mira.id, endDate: today,
    });
    expect(status).toBe(400);
  });

  it('finishes a one-time pact with one check-in, and tells only the friend', async () => {
    const { alex, mira } = await pair();
    const { body } = await create(alex, {
      title: 'Hand in the application', type: 'once', keeperUserId: mira.id, endDate: addDaysToKey(today, 4),
    });
    expect(body.pact).toMatchObject({ type: 'once', daysOfWeek: null, goalTarget: null });
    expect((await checkIn(alex, body.pact, { date: today, status: 'failed' })).status).toBe(409);
    const done = await checkIn(alex, body.pact, { date: today });
    expect(done.body.pact.status).toBe('completed');
    expect(done.body.pact.endedAt).not.toBeNull();
    expect(await types(mira)).toEqual(['pact_finished', 'keeper_named']);
    expect(await types(alex)).toEqual([]);
  });

  it('keeps a chosen last day when a proposal is accepted later, and refuses one that has passed', async () => {
    const { alex, mira } = await pair();
    const endDate = addDaysToKey(today, 20);
    const over = { status: 'pending' as const, isMutual: true, startDate: ago(3), endIsFixed: true };
    const live = await seedPact(alex, mira, { ...over, endDate, mutualPactId: crypto.randomUUID() });
    const stale = await seedPact(alex, mira, { ...over, endDate: ago(1), mutualPactId: crypto.randomUUID() });

    expect((await call(mira, 'POST', `/pacts/${live.id}/accept`)).status).toBe(200);
    const twins = (await call(mira, 'GET', '/pacts')).body.pacts.filter((p: Wire) => p.mutualPactId === live.mutualPactId);
    for (const t of twins) if (t.id !== live.id) trackPact(t.id);
    expect(twins).toHaveLength(2);
    for (const t of twins) expect(t).toMatchObject({ status: 'active', startDate: today, endDate });

    const refused = await call(mira, 'POST', `/pacts/${stale.id}/accept`);
    expect([refused.status, refused.body.code]).toEqual([409, 'expired']);
  });
});

describe('when a pact counts as kept', () => {
  const run = { title: 'Run', type: 'frequency', daysOfWeek: ALL, endDate: addDaysToKey(today, 29) };
  const swim = { title: 'Swim 40 km', type: 'goal', goalTarget: 40, goalUnit: 'km', endDate: null };
  const swam = (as: UserRow, pact: { id: string }, progressValue: number) =>
    db.insert(checkIns).values({ pactId: pact.id, userId: as.id, date: ago(1), status: 'completed', progressValue, timezone: 'UTC' });
  const statuses = async (as: UserRow) =>
    Object.fromEntries((await call(as, 'GET', '/pacts')).body.pacts.map((p: Wire) => [p.creatorUserId, p.status]));

  it('is chosen when it is made, and stays as it was for an app that says nothing', async () => {
    const { alex, mira } = await pair();
    const limits = async (body: Wire) => {
      const { status, body: answer } = await create(alex, { keeperUserId: mira.id, ...body });
      return status === 201 ? [answer.pact.missesAllowed, answer.pact.goalEnough] : status;
    };
    expect(await limits(run)).toEqual([6, null]);
    expect(await limits({ ...run, missesAllowed: null })).toEqual([6, null]);
    expect(await limits({ ...run, missesAllowed: 0 })).toEqual([0, null]);
    expect(await limits({ ...run, missesAllowed: 1e12 })).toEqual([29, null]);
    expect(await limits({ ...run, endDate: null, missesAllowed: 4 })).toEqual([null, null]);
    expect(await limits(swim)).toEqual([null, 40]);
    expect(await limits({ ...swim, goalEnough: 30.5 })).toEqual([null, 30.5]);
    expect(await limits({ title: 'Apply', type: 'once', endDate: today, missesAllowed: 1, goalEnough: 1 })).toEqual([null, null]);
    for (const missesAllowed of [-1, 1.5, '6', true]) expect(await limits({ ...run, missesAllowed })).toBe(400);
    for (const goalEnough of [0, -1, 40.5, '30']) expect(await limits({ ...swim, goalEnough })).toBe(400);
  });

  it('decides how a pact ends', async () => {
    const { alex, mira } = await pair();
    const over = { startDate: ago(4), endDate: ago(2) };
    const strict = await seedPact(alex, mira, { ...over, missesAllowed: 0 });
    const easy = await seedPact(alex, mira, { ...over, missesAllowed: 1 });
    for (const pact of [strict, easy]) {
      for (const n of [4, 3]) {
        await db.insert(checkIns).values({ pactId: pact.id, userId: alex.id, date: ago(n), status: 'completed', timezone: 'UTC' });
      }
    }
    const { pacts: list } = (await call(alex, 'GET', '/pacts')).body;
    const status = (p: PactRow) => list.find((x: Wire) => x.id === p.id).status;
    expect([status(strict), status(easy)]).toEqual(['incomplete', 'completed']);
  });

  it('goes for both when they do it together', async () => {
    const { alex, mira } = await pair();
    for (const [body, limits] of [
      [{ ...run, missesAllowed: 2 }, { missesAllowed: 2, goalEnough: null }],
      [{ ...swim, goalEnough: 30 }, { missesAllowed: null, goalEnough: 30 }],
    ] as const) {
      const { pact } = (await create(alex, { ...body, keeperUserId: mira.id, isMutual: true })).body;
      expect(pact).toMatchObject(limits);
      await call(mira, 'POST', `/pacts/${pact.id}/accept`);
      const twin = (await call(mira, 'GET', '/pacts')).body.pacts.find((p: Wire) => p.creatorUserId === mira.id && p.mutualPactId === pact.mutualPactId);
      trackPact(twin.id);
      expect(twin).toMatchObject(limits);
    }
  });

  it('lets someone stop a goal that has come far enough, and the friend goes on', async () => {
    const { alex, mira } = await pair();
    const shared = { ...swim, daysOfWeek: null, type: 'goal' as const, goalEnough: 30, startDate: ago(3), isMutual: true, mutualPactId: crypto.randomUUID() };
    const mine = await seedPact(alex, mira, shared);
    const theirs = await seedPact(mira, alex, shared);
    await swam(alex, mine, 32);
    await swam(mira, theirs, 12);

    expect((await call(alex, 'POST', `/pacts/${mine.id}/cancel`)).status).toBe(200);
    expect(await statuses(alex)).toEqual({ [alex.id]: 'completed', [mira.id]: 'active' });
    expect((await inbox(mira))[0]).toMatchObject({
      type: 'pact_finished', title: 'Alex’s pact is over', body: 'Swim 40 km. 32 of 40 km, and 30 was enough.', data: { reached: true, enough: 30 },
    });
    expect((await call(alex, 'POST', `/pacts/${mine.id}/cancel`)).status).toBe(409);

    // Not far enough: it is ended, as before.
    expect((await call(mira, 'POST', `/pacts/${theirs.id}/cancel`)).status).toBe(200);
    expect(await statuses(mira)).toEqual({ [alex.id]: 'completed', [mira.id]: 'cancelled' });
    expect((await types(alex))[0]).toBe('pact_voided');
  });
});

describe('check-ins', () => {
  it('are seen by both, and the first answer of a day stands', async () => {
    const { alex, mira } = await pair();
    const pact = await seedPact(alex, mira);
    const first = await checkIn(alex, pact, { date: today });
    expect([first.status, first.body.created]).toEqual([201, true]);
    const again = await checkIn(alex, pact, { date: today, status: 'failed' });
    expect([again.status, again.body.created, again.body.checkIn.status]).toEqual([200, false, 'completed']);
    for (const who of [alex, mira]) {
      expect((await call(who, 'GET', '/pacts')).body.checkIns).toEqual([first.body.checkIn]);
    }
  });

  it('answer two taps at the same time with one row', async () => {
    const { alex, mira } = await pair();
    const pact = await seedPact(alex, mira);
    const both = await Promise.all([checkIn(alex, pact, { date: today }), checkIn(alex, pact, { date: today })]);
    expect(both.map((r) => r.body.created).sort()).toEqual([false, true]);
  });

  it('are only for the one who made the pact, on days that count', async () => {
    const { alex, mira } = await pair();
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    const pact = await seedPact(alex, mira, { startDate: ago(5) });
    const rest = await seedPact(alex, mira, { daysOfWeek: [(weekday + 1) % 7] });
    const ended = await seedPact(alex, mira, { status: 'cancelled' });
    const soon = await seedPact(alex, mira, { startDate: addDaysToKey(today, 1) });
    const goal = await seedPact(alex, mira, { type: 'goal', goalTarget: 40, goalUnit: 'km' });

    expect((await checkIn(mira, pact, { date: today })).status).toBe(403);
    const code = async (p: PactRow, body: Wire) => {
      const r = await checkIn(alex, p, body);
      return [r.status, r.body.code];
    };
    expect(await code(pact, { date: addDaysToKey(today, 1) })).toEqual([409, 'day_not_started']);
    expect(await code(pact, { date: ago(2) })).toEqual([409, 'day_closed']);
    expect(await code(rest, { date: today })).toEqual([409, 'not_a_due_day']);
    expect(await code(ended, { date: today })).toEqual([409, 'not_active']);
    expect(await code(soon, { date: today })).toEqual([409, 'outside_pact']);
    for (const [p, body] of [
      [pact, { date: 'today' }],
      [pact, { date: today, progressValue: 2 }],
      [goal, { date: today }],
      [goal, { date: today, progressValue: 0 }],
      [goal, { date: today, status: 'failed' }],
    ] as const) {
      expect((await checkIn(alex, p, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await call(alex, 'POST', '/pacts/not-a-uuid/check-ins', { date: today })).status).toBe(404);
  });

  it('add up towards a number, tell the friend, and finish at the target', async () => {
    const { alex, mira } = await pair();
    const goal = await seedPact(alex, mira, {
      title: 'Swim 40 km', type: 'goal', goalTarget: 40, goalUnit: 'km', daysOfWeek: null, endDate: null, startDate: ago(3),
    });
    await db.insert(checkIns).values({ pactId: goal.id, userId: alex.id, date: ago(2), status: 'completed', progressValue: 26, timezone: 'UTC' });
    const added = await checkIn(alex, goal, { date: today, progressValue: 1.5 });
    expect(added.body.pact.status).toBe('active');
    expect((await inbox(mira))[0]).toMatchObject({ title: 'Alex added 1.5 km', body: 'Swim 40 km, 27.5 of 40 km so far' });

    await db.delete(checkIns).where(and(eq(checkIns.pactId, goal.id), eq(checkIns.date, today)));
    const done = await checkIn(alex, goal, { date: today, progressValue: 14 });
    expect(done.body.pact.status).toBe('completed');
    expect((await inbox(mira))[0]).toMatchObject({ type: 'pact_finished', title: 'Alex got there' });
  });

  it('"I didn’t make it" tells the friend at once, and the day can’t be changed after', async () => {
    const { alex, mira } = await pair();
    const pact = await seedPact(alex, mira);
    expect((await checkIn(alex, pact, { date: today, status: 'failed' })).body.checkIn.status).toBe('failed');
    expect(await types(mira)).toEqual(['pact_breach']);
    expect((await checkIn(alex, pact, { date: today })).body.created).toBe(false);
    await sweepFor(alex.id, new Date(Date.now() + 86_400_000));
    expect(await types(mira)).toEqual(['pact_breach']);
  });
});

describe('"I didn’t make it" on a one-time pact', () => {
  const once = { type: 'once' as const, daysOfWeek: null, startDate: ago(3), endDate: today };

  it('ends the pact on its last day, and the friend hears it at once', async () => {
    const { alex, mira } = await pair();
    const pact = await seedPact(alex, mira, once);
    const missed = await checkIn(alex, pact, { date: today, status: 'failed' });
    expect(missed).toMatchObject({ status: 201, body: { checkIn: { status: 'failed' }, pact: { status: 'incomplete' } } });
    expect(await types(mira)).toEqual(['pact_finished']);
    expect((await inbox(mira))[0].data).toMatchObject({ pactType: 'once', reached: false });

    // It stands, and nobody hears it twice.
    expect((await checkIn(alex, pact, { date: today })).body).toMatchObject({ created: false, checkIn: { status: 'failed' } });
    await sweepFor(alex.id, new Date(Date.now() + 2 * 86_400_000));
    expect(await types(mira)).toEqual(['pact_finished']);
    expect(await types(alex)).toEqual([]);
  });

  it('waits for the last day', async () => {
    const { alex, mira } = await pair();
    const pact = await seedPact(alex, mira, { ...once, endDate: addDaysToKey(today, 3) });
    const early = await checkIn(alex, pact, { date: today, status: 'failed' });
    expect([early.status, early.body.code]).toEqual([409, 'not_a_due_day']);
    expect((await checkIn(alex, pact, { date: today })).body.pact.status).toBe('completed');
  });

  it('may arrive late, after the pact has ended', async () => {
    const { alex, mira } = await pair();
    const day = ago(2);
    const pact = await seedPact(alex, mira, { ...once, startDate: ago(5), endDate: day });
    await sweepFor(alex.id);
    expect(await types(mira)).toEqual(['pact_finished']);
    const late = await checkIn(alex, pact, { date: day, status: 'failed', checkedAt: `${day}T12:00:00.000Z` });
    expect(late).toMatchObject({ status: 201, body: { pact: { status: 'incomplete' } } });
    expect(await types(mira)).toEqual(['pact_finished']);
  });
});

describe('a check-in saved offline', () => {
  const day = ago(3);
  const checkedAt = `${day}T12:00:00.000Z`;

  it('replaces the miss the server wrote, and tells the friend', async () => {
    const { alex, mira } = await pair();
    const pact = await seedPact(alex, mira, { startDate: day });
    await call(mira, 'GET', '/pacts');
    const late = await checkIn(alex, pact, { date: day, checkedAt });
    expect([late.status, late.body.checkIn.status]).toEqual([201, 'completed']);
    expect((await inbox(mira))[0]).toMatchObject({ type: 'miss_corrected', data: { date: day } });
    expect((await checkIn(alex, pact, { date: day, checkedAt })).body.created).toBe(false);
  });

  it('must have been tapped while the day was open, within a week', async () => {
    const { alex, mira } = await pair();
    const pact = await seedPact(alex, mira, { startDate: ago(20) });
    for (const [date, at] of [
      [day, `${ago(2)}T12:00:00Z`], // tapped the day after
      [day, new Date(Date.now() + 3_600_000).toISOString()], // from the future
      [ago(9), `${ago(9)}T12:00:00Z`], // too long ago
    ]) {
      expect((await checkIn(alex, pact, { date, checkedAt: at })).body.code).toBe('day_closed');
    }
    expect((await checkIn(alex, pact, { date: day, checkedAt: 'noon' })).status).toBe(400);
  });

  it('does not overrule a miss the person reported', async () => {
    const { alex, mira } = await pair();
    const pact = await seedPact(alex, mira, { startDate: day });
    await db.insert(checkIns).values({ pactId: pact.id, userId: alex.id, date: day, status: 'failed', timezone: 'UTC' });
    expect((await checkIn(alex, pact, { date: day, checkedAt })).body).toMatchObject({ created: false, checkIn: { status: 'failed' } });
  });

  it('counts a pact that had already ended once more', async () => {
    const { alex, mira } = await pair();
    const pact = await seedPact(alex, mira, { startDate: day, endDate: day });
    expect((await call(alex, 'GET', '/pacts')).body.pacts[0].status).toBe('incomplete');
    expect((await checkIn(alex, pact, { date: day, checkedAt })).body.pact.status).toBe('completed');

    const cancelled = await seedPact(alex, mira, { startDate: day, status: 'cancelled' });
    expect((await checkIn(alex, cancelled, { date: day, checkedAt })).body.code).toBe('not_active');
  });
});

describe('closing the days', () => {
  it('happens when either of them looks, once, with one notice for all the days', async () => {
    const { alex, mira } = await pair();
    const pact = await seedPact(alex, mira, { startDate: ago(4) });
    await db.insert(checkIns).values({ pactId: pact.id, userId: alex.id, date: ago(4), status: 'completed', timezone: 'UTC' });
    const [a, b] = await Promise.all([sweepFor(alex.id), sweepFor(mira.id)]);
    expect(a.misses + b.misses).toBeGreaterThanOrEqual(2);
    const { body } = await call(mira, 'GET', '/pacts');
    expect(body.checkIns.filter((c: Wire) => c.status === 'failed')).toHaveLength(a.misses + b.misses);
    expect(await types(mira)).toEqual(['pact_breach']);
    expect(await types(alex)).toEqual([]);
  });

  it('settles what is over and tells both', async () => {
    const { alex, mira } = await pair();
    await seedPact(alex, mira, { startDate: ago(4), endDate: ago(2) });
    expect((await call(alex, 'GET', '/pacts')).body.pacts[0]).toMatchObject({ status: 'incomplete' });
    expect((await inbox(alex))[0]).toMatchObject({ type: 'pact_finished', body: '0 of 3 days kept.' });
    expect((await types(mira)).sort()).toEqual(['pact_breach', 'pact_finished']);
  });

  it('leaves proposals and ended pacts alone', async () => {
    const { alex, mira } = await pair();
    await seedPact(alex, mira, { startDate: ago(9), status: 'pending', isMutual: true });
    await seedPact(alex, mira, { startDate: ago(9), status: 'cancelled' });
    expect(await sweepFor(alex.id)).toEqual({ misses: 0, settled: 0, failed: [] });
  });

  it('goes by the clock of the one who made the pact', async () => {
    const { alex, mira } = await pair({ timezone: 'Pacific/Auckland' }, { timezone: 'America/Los_Angeles' });
    const pact = await seedPact(alex, mira, { startDate: '2027-03-01', endDate: null });
    // 00:31 on the 2nd in Auckland, still the 1st in Los Angeles and in UTC
    await sweepFor(mira.id, new Date('2027-03-01T11:31:00Z'));
    const rows = await db.select().from(checkIns).where(eq(checkIns.pactId, pact.id));
    expect(rows).toMatchObject([{ date: '2027-03-01', status: 'failed', timezone: 'Pacific/Auckland', bySweep: true }]);
  });

  it('is done for everyone by the cron, which needs its secret', async () => {
    const { alex, mira } = await pair();
    await seedPact(alex, mira, { startDate: ago(3) });
    asUser(alex);
    expect((await api('/cron/sweep')).status).toBe(401);
    expect((await api('/cron/sweep', { token: 'wrong' })).status).toBe(401);
    const run = await api('/cron/sweep', { token: env.cronSecret });
    expect(run.status).toBe(200);
    const rows = await db.select().from(notifications).where(eq(notifications.userId, mira.id));
    expect(rows.map((r) => r.type)).toEqual(['pact_breach']);
  });
});

describe('"With my reminder"', () => {
  it('holds the news back until the friend’s own reminder, and drops it if the day was kept', async () => {
    const { alex, mira } = await pair({}, { missNotice: 'reminder', notificationTime: '12:00', timezone: 'Europe/Oslo' });
    const pact = await seedPact(alex, mira);
    await checkIn(alex, pact, { date: today, status: 'failed' });
    expect(await inbox(mira)).toEqual([]);
    const [row] = await db.select().from(notifications).where(eq(notifications.userId, mira.id));
    expect(row.sentAt.toLocaleString('sv', { timeZone: 'Europe/Oslo' })).toBe(`${addDaysToKey(today, 1)} 12:00:00`);

    const swept = await seedPact(alex, mira, { startDate: ago(3), endDate: ago(3), title: 'Swim' });
    await db.update(notifications).set({ sentAt: new Date(Date.now() + 3_600_000), pactId: swept.id, data: { dates: [ago(3)] } }).where(eq(notifications.id, row.id));
    await db.insert(checkIns).values({ pactId: swept.id, userId: alex.id, date: ago(3), status: 'failed', timezone: 'UTC', bySweep: true });
    await checkIn(alex, swept, { date: ago(3), checkedAt: `${ago(3)}T12:00:00Z` });
    const left = await db.select().from(notifications).where(eq(notifications.userId, mira.id));
    expect(left.map((n) => n.type)).not.toContain('pact_breach');
    expect(left.map((n) => n.type)).not.toContain('miss_corrected');
  });
});

describe('a nudge', () => {
  it('goes from the friend, once a day, while today is open', async () => {
    const { alex, mira } = await pair();
    const pact = await seedPact(alex, mira);
    const nudge = (as: UserRow, p = pact) => call(as, 'POST', `/pacts/${p.id}/nudge`);
    expect((await nudge(alex)).status).toBe(403);
    const both = await Promise.all([nudge(mira), nudge(mira)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await inbox(alex))[0]).toMatchObject({ type: 'nudge', title: 'Mira gave you a nudge' });
    expect((await call(mira, 'GET', '/pacts')).body.pacts[0].nudgedToday).toBe(true);

    const kept = await seedPact(alex, mira);
    await checkIn(alex, kept, { date: today });
    expect((await nudge(mira, kept)).body.code).toBe('nothing_open');
    const over = await seedPact(alex, mira, { status: 'completed' });
    expect((await nudge(mira, over)).body.code).toBe('not_active');
  });
});

describe('the inbox', () => {
  it('follows a friendship and a proposal, and answering reads the question', async () => {
    const alex = await seedUser({ name: 'Alex' });
    const mira = await seedUser({ name: 'Mira' });
    await call(alex, 'POST', '/friends/requests', { email: mira.email });
    const bond = (await call(mira, 'GET', '/friends')).body.incoming[0];
    trackFriendship(bond.friendshipId);
    expect((await inbox(mira))[0]).toMatchObject({ title: 'Alex wants to be friends', readAt: null, friendId: alex.id });
    await call(mira, 'POST', `/friends/${bond.friendshipId}/accept`);
    expect((await inbox(mira))[0].readAt).not.toBeNull();
    expect((await inbox(alex))[0].type).toBe('friend_accepted');

    const { body } = await create(alex, {
      title: 'Read', type: 'frequency', daysOfWeek: ALL, keeperUserId: mira.id, isMutual: true, endDate: null,
    });
    expect((await inbox(mira))[0]).toMatchObject({ type: 'pact_proposed', readAt: null, pactId: body.pact.id });
    await call(mira, 'POST', `/pacts/${body.pact.id}/accept`);
    const twin = (await call(mira, 'GET', '/pacts')).body.pacts.find((p: Wire) => p.creatorUserId === mira.id);
    trackPact(twin.id);
    expect((await inbox(mira))[0].readAt).not.toBeNull();
    expect((await inbox(alex))[0].type).toBe('pact_accepted');

    await call(alex, 'POST', `/pacts/${body.pact.id}/cancel`);
    expect((await inbox(mira))[0]).toMatchObject({ type: 'pact_voided', data: { yoursEnded: true } });

    // A block is never announced.
    const before = (await inbox(alex)).length;
    await call(mira, 'POST', `/friends/${bond.friendshipId}/block`);
    expect(await inbox(alex)).toHaveLength(before);
  });

  it('belongs to one person', async () => {
    const { alex, mira } = await pair();
    const pact = await seedPact(alex, mira);
    await call(mira, 'POST', `/pacts/${pact.id}/nudge`);
    const [row] = await inbox(alex);
    expect((await call(mira, 'POST', `/notifications/${row.id}/read`)).status).toBe(404);
    expect((await call(alex, 'POST', '/notifications/nonsense/read')).status).toBe(404);
    await call(mira, 'POST', '/notifications/read-all');
    expect((await inbox(alex))[0].readAt).toBeNull();
    await call(alex, 'POST', `/notifications/${row.id}/read`);
    const { readAt } = (await inbox(alex))[0];
    await call(alex, 'POST', `/notifications/${row.id}/read`);
    expect((await inbox(alex))[0].readAt).toBe(readAt);
  });
});
