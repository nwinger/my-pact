import { eq } from 'drizzle-orm';
import { decodeJwt } from 'jose';

import { db } from '../db';
import { account } from '../db/schema';

/** Fields Better Auth stores on a user row that the profile shape reads. */
type ProfileInput = {
  id: string;
  name: string;
  email: string;
  timezone?: string | null;
  notificationTime?: string | null;
  tintIndex?: number | null;
  deletedAt?: Date | null;
};

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Postgres throws on a malformed uuid; a bad id in a path is a 404, not a 500. */
export function isUuid(id: string): boolean {
  return UUID_RE.test(id);
}

/**
 * The profile shape the client's `User` type expects (`name` is the username).
 * Shared by every route that returns a user (users.ts, friends.ts) so the wire
 * shape stays identical across endpoints.
 */
export function profile(u: ProfileInput) {
  const deleted = u.deletedAt != null;
  return {
    id: u.id,
    // A name can be missing between a first Apple sign-in and the name screen.
    username: deleted ? 'deleted' : u.name || 'Someone new',
    email: deleted ? '' : u.email,
    timezone: u.timezone ?? 'UTC',
    notificationTime: u.notificationTime ?? '08:00',
    tintIndex: u.tintIndex ?? 0,
    deleted,
  };
}

type OwnProfileInput = ProfileInput & {
  remindersEnabled?: boolean | null;
  missNotice?: string | null;
};

/** What only the person themselves gets to see: preferences and ways to sign in. */
export async function ownProfile(u: OwnProfileInput) {
  return {
    ...profile(u),
    username: u.name,
    remindersEnabled: u.remindersEnabled ?? true,
    missNotice: u.missNotice ?? 'now',
    needsName: u.name === '',
    signInMethods: (await listMethods(u)).map((m) => m.method),
  };
}

export type SignInMethod = { method: 'password' | 'apple' | 'google'; email?: string };

/** The ways this person signs in, with the address each of them uses. */
export async function listMethods(u: { id: string; email: string }): Promise<SignInMethod[]> {
  const rows = await db
    .select()
    .from(account)
    .where(eq(account.userId, u.id))
    .orderBy(account.createdAt);
  return rows.flatMap((row): SignInMethod[] => {
    if (row.providerId === 'credential') return [{ method: 'password', email: u.email }];
    if (row.providerId !== 'apple' && row.providerId !== 'google') return [];
    const email = row.idToken ? decodeJwt(row.idToken).email : undefined;
    return [{ method: row.providerId, ...(typeof email === 'string' ? { email } : {}) }];
  });
}
