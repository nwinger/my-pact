import { and, eq, inArray, isNull, or } from 'drizzle-orm';

import { db } from '../db';
import { checkIns, pacts, user } from '../db/schema';
import { openDays } from './dates';
import {
  type Entry,
  type Outcome,
  type PactRow,
  limit,
  missesInARow,
  outcome,
  unrecordedMisses,
} from './ledger';
import { copy } from './notification-copy';
import { missNoticeTime, notify } from './notifications';
import { deliver } from './push';
import type { DbHandle } from './severance';

/**
 * The Sweep closes the books: it records a miss for every closed due day
 * without a check-in, and settles pacts whose last day has closed. It runs
 * before every read of pacts or the inbox, and from the cron for people
 * nobody looks in on (ADR-0032). Running it twice, or twice at the same
 * time, changes nothing: each pact is locked while it is swept.
 */
export type SweepResult = { misses: number; settled: number; failed: string[] };

type UserRow = typeof user.$inferSelect;
type Due = { pact: PactRow; creator: UserRow };

/** Sweep every active pact this person made or holds, and push what the others should hear. */
export async function sweepFor(userId: string, now = new Date()): Promise<SweepResult> {
  const scope = or(eq(pacts.creatorUserId, userId), eq(pacts.keeperUserId, userId));
  const result = await sweepWhere(scope, now);
  if (result.misses + result.settled > 0) await deliver();
  return result;
}

/** Sweep everyone. The cron route pushes afterwards. */
export function sweepAll(now = new Date()): Promise<SweepResult> {
  return sweepWhere(undefined, now);
}

async function sweepWhere(scope: ReturnType<typeof or>, now: Date): Promise<SweepResult> {
  const candidates: Due[] = await db
    .select({ pact: pacts, creator: user })
    .from(pacts)
    .innerJoin(user, eq(user.id, pacts.creatorUserId))
    .where(and(eq(pacts.status, 'active'), isNull(pacts.deletedAt), scope))
    .orderBy(pacts.id);
  const result: SweepResult = { misses: 0, settled: 0, failed: [] };
  if (candidates.length === 0) return result;

  const rows = await db
    .select()
    .from(checkIns)
    .where(
      inArray(
        checkIns.pactId,
        candidates.map((c) => c.pact.id)
      )
    );
  const byPact = Map.groupBy(rows, (r) => r.pactId);

  for (const { pact, creator } of candidates) {
    const open = openDays(creator.timezone ?? 'UTC', now);
    const entries = byPact.get(pact.id) ?? [];
    // Most reads find nothing to do, and then no transaction is opened.
    if (unrecordedMisses(pact, entries, open).length === 0 && !outcome(pact, entries, open)) continue;
    try {
      const swept = await sweepPact(pact.id, creator, open, now);
      result.misses += swept.misses;
      result.settled += swept.settled;
    } catch (e) {
      // One pact must not stop the others, or the read that asked for this.
      console.error(`Sweep failed for pact ${pact.id}:`, e);
      result.failed.push(pact.id);
    }
  }
  return result;
}

async function sweepPact(
  pactId: string,
  creator: UserRow,
  open: string[],
  now: Date
): Promise<{ misses: number; settled: number }> {
  return db.transaction(async (tx) => {
    const pact = await lockPact(tx, pactId);
    if (!pact || pact.status !== 'active') return { misses: 0, settled: 0 };

    let entries: Entry[] = await entriesOf(tx, pactId);
    const missed = unrecordedMisses(pact, entries, open);
    if (missed.length > 0) {
      await tx.insert(checkIns).values(
        missed.map((date) => ({
          pactId,
          userId: pact.creatorUserId,
          date,
          status: 'failed' as const,
          timezone: creator.timezone ?? 'UTC',
          bySweep: true,
        }))
      );
      entries = await entriesOf(tx, pactId);
      await notifyMiss(tx, pact, creator, missed, entries, now);
    }

    const end = outcome(pact, entries, open);
    if (end) await finish(tx, pact, end, now, 'both');
    return { misses: missed.length, settled: end ? 1 : 0 };
  });
}

/** Lock the row, so that check-ins and sweeps of one pact wait for each other. */
export async function lockPact(tx: DbHandle, pactId: string): Promise<PactRow | null> {
  const [row] = await tx.select().from(pacts).where(eq(pacts.id, pactId)).for('update');
  return row && !row.deletedAt ? row : null;
}

export function entriesOf(tx: DbHandle, pactId: string) {
  return tx.select().from(checkIns).where(eq(checkIns.pactId, pactId)).orderBy(checkIns.date);
}

/** Tell the one who holds the pact that days were missed. One row, however many days. */
export async function notifyMiss(
  tx: DbHandle,
  pact: PactRow,
  creator: Pick<UserRow, 'id' | 'name'>,
  dates: string[],
  entries: Entry[],
  now: Date
): Promise<void> {
  const [keeper] = await tx.select().from(user).where(eq(user.id, pact.keeperUserId));
  await notify(tx, {
    userId: keeper.id,
    copy: copy.missed(creator.name, pact.title, dates, missesInARow(entries)),
    pactId: pact.id,
    friendId: creator.id,
    sentAt: missNoticeTime(keeper, dates[dates.length - 1], now),
  });
}

/**
 * Write the outcome and tell about it. A check-in that finishes a pact tells
 * only the one who holds it: the other is looking at the screen.
 */
export async function finish(
  tx: DbHandle,
  pact: PactRow,
  end: Outcome,
  now: Date,
  tell: 'both' | 'keeper'
): Promise<PactRow> {
  const [row] = await tx
    .update(pacts)
    .set({ status: end.status, endedAt: pact.endedAt ?? now, updatedAt: now })
    .where(eq(pacts.id, pact.id))
    .returning();
  const people = await tx
    .select()
    .from(user)
    .where(inArray(user.id, [pact.creatorUserId, pact.keeperUserId]));
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? '';
  const facts = {
    title: pact.title,
    pactType: pact.type,
    reached: end.status === 'completed',
    kept: end.kept,
    days: end.days,
    total: end.total,
    target: pact.goalTarget,
    enough: limit(pact).goalEnough,
    unit: pact.goalUnit,
  };
  await notify(tx, {
    userId: pact.keeperUserId,
    copy: copy.pactFinished('keeper', nameOf(pact.creatorUserId), facts),
    pactId: pact.id,
    friendId: pact.creatorUserId,
  });
  if (tell === 'both') {
    await notify(tx, {
      userId: pact.creatorUserId,
      copy: copy.pactFinished('creator', nameOf(pact.keeperUserId), facts),
      pactId: pact.id,
      friendId: pact.keeperUserId,
    });
  }
  return row;
}
