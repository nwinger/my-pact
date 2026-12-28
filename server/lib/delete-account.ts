import { and, eq, isNull, like, or } from 'drizzle-orm';

import { db } from '../db';
import {
  account,
  friendships,
  notifications,
  pacts,
  requestLimits,
  session,
  user,
  verification,
} from '../db/schema';
import { revokeApple } from './apple';
import { copy } from './notification-copy';
import { notify } from './notifications';
import { severPactsInvolving } from './severance';

/**
 * Delete an account (ADR-0032, which changes ADR-0016). In one transaction:
 * every live pact ends, friends are told, and everything that is only this
 * person's is erased. The user row stays as an empty shell, because pacts a
 * friend made still name them as the one who held it.
 */
export async function deleteAccount(me: { id: string; name: string; email: string }): Promise<void> {
  const appleAccounts = await db.transaction(async (tx) => {
    const ended = await severPactsInvolving(tx, me.id);

    const bonds = await tx
      .select()
      .from(friendships)
      .where(
        and(
          or(eq(friendships.requesterId, me.id), eq(friendships.addresseeId, me.id)),
          eq(friendships.status, 'accepted'),
          isNull(friendships.deletedAt)
        )
      );
    const other = (a: string, b: string) => (a === me.id ? b : a);
    // Someone can share a live pact without being a friend any more (ADR-0007).
    const toTell = new Set([
      ...bonds.map((b) => other(b.requesterId, b.addresseeId)),
      ...ended.map((p) => other(p.creatorUserId, p.keeperUserId)),
    ]);
    for (const friendId of toTell) {
      const titles = ended
        .filter((p) => p.creatorUserId === friendId || p.keeperUserId === friendId)
        .map((p) => p.title);
      await notify(tx, {
        userId: friendId,
        // The two halves of a pact made together have the same title.
        copy: copy.friendLeft(me.name || 'A friend', [...new Set(titles)]),
        friendId: me.id,
      });
    }

    // Takes their check-ins and nudges along.
    await tx.delete(pacts).where(eq(pacts.creatorUserId, me.id));
    await tx
      .delete(friendships)
      .where(or(eq(friendships.requesterId, me.id), eq(friendships.addresseeId, me.id)));
    await tx.delete(notifications).where(eq(notifications.userId, me.id));
    await tx.delete(session).where(eq(session.userId, me.id));
    const accounts = await tx.delete(account).where(eq(account.userId, me.id)).returning();
    await tx
      .delete(verification)
      .where(or(eq(verification.value, me.id), eq(verification.identifier, me.email)));
    await tx.delete(requestLimits).where(like(requestLimits.key, `%:${me.id}`));

    await tx
      .update(user)
      .set({
        name: 'deleted',
        // .invalid can never receive mail, and the real address is free again
        email: `deleted-${me.id}@mypact.invalid`,
        emailVerified: false,
        image: null,
        timezone: 'UTC',
        notificationTime: '08:00',
        remindersEnabled: false,
        missNotice: 'now',
        tintIndex: 0,
        deletedAt: new Date(),
      })
      .where(eq(user.id, me.id));
    return accounts.filter((a) => a.providerId === 'apple');
  });

  // After the commit: Apple being down must not keep the account alive.
  for (const apple of appleAccounts) await revokeApple(apple);
}
