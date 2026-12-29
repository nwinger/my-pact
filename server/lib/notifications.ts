import { and, desc, eq, gt, isNull, lte, sql } from 'drizzle-orm';

import { db } from '../db';
import { notifications, type user } from '../db/schema';
import { addDaysToKey, instantOf } from './dates';
import type { Copy, NotificationType } from './notification-copy';
import type { DbHandle } from './severance';

type Recipient = Pick<typeof user.$inferSelect, 'timezone' | 'notificationTime' | 'missNotice'>;

/**
 * The only insert into `notifications` (ADR-0023). Pass the transaction of
 * the change it tells about, so that neither can exist without the other.
 */
export async function notify(
  handle: DbHandle,
  row: { userId: string; copy: Copy; pactId?: string; friendId?: string; sentAt?: Date }
): Promise<void> {
  await handle.insert(notifications).values({
    userId: row.userId,
    ...row.copy,
    pactId: row.pactId ?? null,
    friendId: row.friendId ?? null,
    ...(row.sentAt ? { sentAt: row.sentAt } : {}),
  });
}

/** Answering a request reads the row that brought it. */
export async function markRead(
  handle: DbHandle,
  match: { userId: string; type: NotificationType } & ({ friendId: string } | { pactId: string })
): Promise<void> {
  await handle
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.userId, match.userId),
        eq(notifications.type, match.type),
        'friendId' in match
          ? eq(notifications.friendId, match.friendId)
          : eq(notifications.pactId, match.pactId),
        isNull(notifications.readAt)
      )
    );
}

/**
 * When the one who holds a pact hears of a miss: now, or with their own
 * reminder the day after the missed day. Never earlier than now.
 */
export function missNoticeTime(recipient: Recipient, missedDay: string, now: Date): Date {
  if (recipient.missNotice !== 'reminder') return now;
  const at = instantOf(
    addDaysToKey(missedDay, 1),
    recipient.notificationTime ?? '08:00',
    recipient.timezone ?? 'UTC'
  );
  return at > now ? at : now;
}

/**
 * Take back a miss notice that is still held back ('reminder') when that day
 * turns out to be kept. Returns false when it has been told already, or tells
 * about more days than this one.
 */
export async function withdrawMissNotice(
  handle: DbHandle,
  pactId: string,
  date: string
): Promise<boolean> {
  const withdrawn = await handle
    .delete(notifications)
    .where(
      and(
        eq(notifications.pactId, pactId),
        eq(notifications.type, 'pact_breach'),
        gt(notifications.sentAt, sql`now()`),
        sql`${notifications.data}->'dates' = ${JSON.stringify([date])}::jsonb`
      )
    )
    .returning({ id: notifications.id });
  return withdrawn.length > 0;
}

/** What a person may see: their own rows, once the time to tell has come. */
export const visibleTo = (userId: string) =>
  and(eq(notifications.userId, userId), lte(notifications.sentAt, sql`now()`));

/** The inbox is the newest 100 (ADR-0024). */
export const newestVisible = (userId: string) =>
  db
    .select()
    .from(notifications)
    .where(visibleTo(userId))
    .orderBy(desc(notifications.sentAt), desc(notifications.id))
    .limit(100);

/** Unread in the inbox: the number on the app's icon, the same as the app counts itself. */
export async function countUnread(userId: string): Promise<number> {
  return (await newestVisible(userId)).filter((n) => !n.readAt).length;
}

export function wireNotification(n: typeof notifications.$inferSelect) {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    data: n.data,
    sentAt: n.sentAt.toISOString(),
    readAt: n.readAt?.toISOString() ?? null,
    pactId: n.pactId,
    friendId: n.friendId,
  };
}
