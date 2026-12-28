import { and, eq, gt, inArray, isNull, lte } from 'drizzle-orm';

import { db } from '../db';
import { notifications, pushDevices, session, user } from '../db/schema';
import { env } from '../env';
import { type ApplePush, type Verdict, sendToApple } from './apns';
import { addDaysToKey, instantOf, localClock, todayInTimezone } from './dates';
import { countUnread } from './notifications';

/**
 * A push is a knock, not a record (ADR-0029): the row in the inbox is what
 * happened, and this tells the phone that there is one. The row is its own
 * outbox (ADR-0033): `pushed_at` is empty until somebody has taken it on.
 */

type Row = typeof notifications.$inferSelect;
type Phone = Pick<typeof pushDevices.$inferSelect, 'token' | 'environment'> &
  Pick<typeof user.$inferSelect, 'timezone' | 'missNotice'> & { userId: string };

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** `sent_at` is the database's clock and `now` is ours. A row written just now must not look like tomorrow's. */
const CLOCKS_APART = 5000;

/** What a request sends: the news it wrote itself. */
export const JUST_NOW = MINUTE;
/** What the schedule sends: also what was held back, and what failed. Older news stays in the inbox. */
export const LAST_DAY = DAY;

/** Without keys nothing is sent. In development it is printed instead, like mail. */
export function canPush(): boolean {
  return env.dev || env.applePush !== null;
}

/**
 * Push every row whose time has come and that nobody has pushed. Call it after
 * the commit, never inside the transaction. Never throws: a push that doesn't
 * get through must not undo what it tells about.
 */
export async function deliver(
  window: number = JUST_NOW,
  now = new Date()
): Promise<{ pushed: number; failed: number }> {
  if (!canPush()) return { pushed: 0, failed: 0 };
  try {
    return await deliverDue(window, now);
  } catch (e) {
    console.error('Could not push:', e);
    return { pushed: 0, failed: 1 };
  }
}

async function deliverDue(window: number, now: Date) {
  // Taking the rows and marking them is one statement, so two runs at the same
  // time never push the same row.
  const rows = await db
    .update(notifications)
    .set({ pushedAt: now })
    .where(
      and(
        isNull(notifications.pushedAt),
        isNull(notifications.readAt),
        lte(notifications.sentAt, new Date(now.getTime() + CLOCKS_APART)),
        gt(notifications.sentAt, new Date(now.getTime() - window))
      )
    )
    .returning();
  if (rows.length === 0) return { pushed: 0, failed: 0 };

  const phones: Phone[] = await db
    .select({
      userId: session.userId,
      token: pushDevices.token,
      environment: pushDevices.environment,
      timezone: user.timezone,
      missNotice: user.missNotice,
    })
    .from(pushDevices)
    .innerJoin(session, eq(session.id, pushDevices.sessionId))
    .innerJoin(user, eq(user.id, session.userId))
    .where(and(inArray(session.userId, [...new Set(rows.map((r) => r.userId))]), gt(session.expiresAt, now)));
  const unread = new Map<string, number>();
  for (const id of new Set(phones.map((p) => p.userId))) unread.set(id, await countUnread(id));

  const sends = rows.flatMap((row) =>
    phones
      .filter((phone) => phone.userId === row.userId)
      .map((phone) => ({ row, push: compose(row, phone, unread.get(row.userId) ?? 0, now) }))
      .filter(({ push }) => push.expiresAt > now)
  );
  const verdicts = await send(sends.map((s) => s.push));

  const gone = sends.filter((_, i) => verdicts[i] === 'gone').map((s) => s.push.token);
  if (gone.length > 0) {
    // Not one that was registered again while we were sending.
    await db.delete(pushDevices).where(and(inArray(pushDevices.token, gone), lte(pushDevices.updatedAt, now)));
  }
  const idsWith = (verdict: Verdict) =>
    new Set(sends.filter((_, i) => verdicts[i] === verdict).map((s) => s.row.id));
  const pushed = idsWith('sent');
  // Heard on one phone is heard. The rest is left for the next scheduled run.
  const failed = [...idsWith('failed')].filter((id) => !pushed.has(id));
  if (failed.length > 0) {
    await db.update(notifications).set({ pushedAt: null }).where(inArray(notifications.id, failed));
  }
  return { pushed: pushed.size, failed: failed.length };
}

async function send(pushes: ApplePush[]): Promise<Verdict[]> {
  if (env.applePush) return sendToApple(pushes);
  for (const p of pushes) console.log(`\n── Push to ${p.token} ──\n${JSON.stringify(p.payload, null, 2)}\n`);
  return pushes.map(() => 'sent');
}

/** One row for one phone, in Apple's shape. The app finds the row again by its `id`. */
export function compose(row: Row, phone: Phone, unread: number, now: Date): ApplePush {
  const timezone = phone.timezone ?? 'UTC';
  const quiet = isQuiet(row, phone, now);
  return {
    token: phone.token,
    environment: phone.environment,
    id: row.id,
    expiresAt:
      row.type === 'nudge'
        ? // "Still open today" is no longer true tomorrow.
          instantOf(addDaysToKey(todayInTimezone(timezone, row.sentAt), 1), '00:00', timezone)
        : new Date(now.getTime() + 7 * DAY),
    payload: {
      aps: {
        alert: { title: row.title, body: shorten(row.body) },
        badge: unread,
        'thread-id': row.pactId ?? 'friends',
        'interruption-level': quiet ? 'passive' : 'active',
        ...(quiet ? {} : { sound: 'default' }),
      },
      id: row.id,
      type: row.type,
      pactId: row.pactId,
      friendId: row.friendId,
    },
  };
}

/**
 * Days close at midnight, and nobody should be woken by that: from 22 to 7 it
 * goes into the list on the lock screen, with no sound and no banner. Two kinds
 * come as usual: a nudge is about today, and with `missNotice: "reminder"` the
 * person chose the time.
 */
function isQuiet(row: Row, phone: Phone, now: Date): boolean {
  if (row.type === 'nudge') return false;
  if (row.type === 'pact_breach' && phone.missNotice === 'reminder') return false;
  const hour = localClock(phone.timezone ?? 'UTC', now).minutes / 60;
  return hour < 7 || hour >= 22;
}

/** Apple takes 4 KB in all. Someone who leaves can take many pacts along. */
function shorten(body: string): string {
  const letters = [...body];
  return letters.length <= 300 ? body : `${letters.slice(0, 299).join('')}…`;
}
