import { randomUUID } from 'node:crypto';

import { and, asc, desc, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import { Hono } from 'hono';

import type { AppEnv } from '../context';
import { db } from '../db';
import { checkIns, friendships, nudges, pacts, user } from '../db/schema';
import { addDaysToKey, daySpanOfKeys, isDateKey, openDays, todayInTimezone } from '../lib/dates';
import { dueDaysThrough, isDueDay, isGivenUp, isReached, limit, outcome, settle, totalProgress } from '../lib/ledger';
import { copy } from '../lib/notification-copy';
import { markRead, notify, withdrawMissNotice } from '../lib/notifications';
import { voidActivePact } from '../lib/severance';
import { entriesOf, finish, lockPact, notifyMiss, sweepFor } from '../lib/sweep';
import { isUuid, profile } from './shared';

export const pactRoutes = new Hono<AppEnv>();

type PactRow = typeof pacts.$inferSelect;

/**
 * One pact on the wire: the flat row with real user ids (ADR-0005). The
 * shape is a contract with the apps, written down in docs/api.md.
 */
function wirePact(p: PactRow, nudgedToday = false) {
  return {
    id: p.id,
    creatorUserId: p.creatorUserId,
    keeperUserId: p.keeperUserId,
    title: p.title,
    description: p.description,
    type: p.type,
    status: p.status,
    startDate: p.startDate,
    endDate: p.endDate,
    daysOfWeek: p.daysOfWeek,
    goalTarget: p.goalTarget,
    goalUnit: p.goalUnit,
    ...limit(p),
    isMutual: p.isMutual,
    mutualPactId: p.mutualPactId,
    tintIndex: p.tintIndex,
    endedAt: p.endedAt?.toISOString() ?? null,
    nudgedToday,
  };
}

function wireCheckIn(c: typeof checkIns.$inferSelect) {
  return {
    id: c.id,
    pactId: c.pactId,
    userId: c.userId,
    date: c.date,
    status: c.status,
    progressValue: c.progressValue,
  };
}

/**
 * GET /pacts — every pact the caller is a party to: pacts they created AND
 * pacts they keep, as flat rows (the client partitions by comparing ids).
 * Two exclusions, applied to both roles alike: soft-deleted rows (removed
 * solo pacts, withdrawn proposals) and `declined` tombstones — a declined
 * proposal stays on the books for future re-proposal throttling but never
 * reaches any client, so it appears in no Archive (ADR-0006). Pending
 * proposals DO travel: the partner discovers incoming ones here on tab
 * focus, and the proposer sees theirs as outgoing.
 *
 * `counterparts` is the profile sidecar: the *other* party of each pact
 * (keeper of mine, creator of kept), deduped, for the client's user cache —
 * a keeper is not necessarily still a friend (ADR-0007: contracts stand
 * after removal), so the friends graph alone cannot supply these profiles.
 * No single-pact GET exists — the detail screen reads the client cache.
 *
 * `checkIns` is the ledger of every listed pact, the same for both roles:
 * naming a keeper is the consent to be seen (ADR-0012). Days that have closed
 * are swept first, so what is returned is never behind (ADR-0032).
 */
pactRoutes.get('/', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);

  await sweepFor(me.id);

  const rows = await db
    .select()
    .from(pacts)
    .where(
      and(
        or(eq(pacts.creatorUserId, me.id), eq(pacts.keeperUserId, me.id)),
        ne(pacts.status, 'declined'),
        isNull(pacts.deletedAt)
      )
    )
    .orderBy(desc(pacts.createdAt));

  const counterpartIds = [
    ...new Set(rows.map((p) => (p.creatorUserId === me.id ? p.keeperUserId : p.creatorUserId))),
  ].filter((id) => id !== me.id);
  const counterpartRows = counterpartIds.length
    ? await db.select().from(user).where(inArray(user.id, counterpartIds))
    : [];

  const ids = rows.map((p) => p.id);
  const ledger = ids.length
    ? await db.select().from(checkIns).where(inArray(checkIns.pactId, ids)).orderBy(asc(checkIns.date))
    : [];
  const nudgeRows = ids.length
    ? await db.select().from(nudges).where(inArray(nudges.pactId, ids))
    : [];
  const zones = new Map([me, ...counterpartRows].map((u) => [u.id, u.timezone ?? 'UTC']));
  const nudgedToday = (p: PactRow) => {
    const today = todayInTimezone(zones.get(p.creatorUserId) ?? 'UTC');
    return nudgeRows.some((n) => n.pactId === p.id && n.date === today);
  };

  return c.json({
    pacts: rows.map((p) => wirePact(p, nudgedToday(p))),
    counterparts: counterpartRows.map(profile),
    checkIns: ledger.map(wireCheckIn),
  });
});

const DAY_RANGE = [0, 1, 2, 3, 4, 5, 6];

/**
 * The commitment-time friendship test (ADR-0007): a live (non-soft-deleted)
 * *accepted* bond between the two users, either direction. Naming a keeper,
 * proposing a mutual pact, and accepting a proposal all require it at the
 * moment of commitment — pending, declined, blocked and removed bonds all
 * fail.
 */
async function hasLiveAcceptedFriendship(a: string, b: string): Promise<boolean> {
  const [bond] = await db
    .select({ id: friendships.id })
    .from(friendships)
    .where(
      and(
        or(
          and(eq(friendships.requesterId, a), eq(friendships.addresseeId, b)),
          and(eq(friendships.requesterId, b), eq(friendships.addresseeId, a))
        ),
        eq(friendships.status, 'accepted'),
        isNull(friendships.deletedAt)
      )
    )
    .limit(1);
  return bond !== undefined;
}

/**
 * POST /pacts — create a SOLO pact, or propose a MUTUAL one (ADR-0006).
 *
 * Solo (`isMutual` unset): the accepted friendship is the keeper's standing
 * consent to witness, so the pact is born `active`.
 *
 * Mutual (`isMutual: true`): consent to be BOUND cannot be presumed, so the
 * create becomes a Proposal — one `pending` row owned by the proposer
 * (creator = proposer, keeper = Partner, `mutualPactId` minted here). The
 * Partner's twin does not exist until they accept, and nothing accrues while
 * pending. The dates below are provisional for a proposal: acceptance
 * re-anchors them to the accepter's today, preserving the span.
 *
 * Three shapes (ADR-0032): frequency (weekdays), goal (a number to reach) and
 * once (one thing before a date). Guards: a title, the terms the shape needs,
 * an end that leaves something to do, plus the commitment-time
 * rule (ADR-0007): the named keeper — witness or Partner — must be a live
 * accepted friend right now.
 *
 * When it counts as kept is chosen here too (ADR-0034): `missesAllowed` on a
 * frequency pact with an end, `goalEnough` on a goal.
 *
 * startDate is always today in the *creator's* stored IANA timezone. The end
 * is what the person chose: `endDate` (the last day, included), `endDate:
 * null` (no end), or `durationDays`, where end = start + duration − 1.
 */
pactRoutes.post('/', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);

  let body: {
    title?: unknown;
    description?: unknown;
    type?: unknown;
    daysOfWeek?: unknown;
    goalTarget?: unknown;
    goalUnit?: unknown;
    missesAllowed?: unknown;
    goalEnough?: unknown;
    keeperUserId?: unknown;
    isMutual?: unknown;
    durationDays?: unknown;
    endDate?: unknown;
    tintIndex?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'A valid JSON body is required.' }, 400);
  }

  if (body.isMutual !== undefined && typeof body.isMutual !== 'boolean') {
    return c.json({ error: 'isMutual must be a boolean.' }, 400);
  }
  const isMutual = body.isMutual === true;

  if (typeof body.title !== 'string' || body.title.trim().length < 1 || body.title.trim().length > 100) {
    return c.json({ error: 'A pact needs a title of 1–100 characters.' }, 400);
  }
  const title = body.title.trim();

  let description: string | null = null;
  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string' || body.description.length > 500) {
      return c.json({ error: 'Descriptions are at most 500 characters.' }, 400);
    }
    description = body.description.trim() || null;
  }

  if (body.type !== 'frequency' && body.type !== 'goal' && body.type !== 'once') {
    return c.json({ error: 'A pact is a frequency, a goal or a once pact.' }, 400);
  }
  const type = body.type;

  // Shape-specific terms; the other shape's fields are ignored, not stored.
  let daysOfWeek: number[] | null = null;
  let goalTarget: number | null = null;
  let goalUnit: string | null = null;
  let missesAllowed: number | null = null;
  let goalEnough: number | null = null;
  if (type === 'frequency') {
    const days = body.daysOfWeek;
    if (
      !Array.isArray(days) ||
      days.length === 0 ||
      !days.every((d) => typeof d === 'number' && DAY_RANGE.includes(d))
    ) {
      return c.json({ error: 'A frequency pact needs at least one weekday (0 = Sunday … 6 = Saturday).' }, 400);
    }
    daysOfWeek = [...new Set(days as number[])].sort((a, b) => a - b);
  } else if (type === 'goal') {
    if (typeof body.goalTarget !== 'number' || !Number.isFinite(body.goalTarget) || body.goalTarget <= 0) {
      return c.json({ error: 'A goal pact needs a target above 0.' }, 400);
    }
    if (typeof body.goalUnit !== 'string' || body.goalUnit.trim().length === 0 || body.goalUnit.trim().length > 20) {
      return c.json({ error: 'A goal pact needs a unit of 1–20 characters.' }, 400);
    }
    goalTarget = body.goalTarget;
    goalUnit = body.goalUnit.trim();
    const enough = body.goalEnough;
    if (enough !== undefined && enough !== null) {
      if (typeof enough !== 'number' || !(enough > 0 && enough <= goalTarget)) {
        return c.json({ error: 'goalEnough must be above 0, and no more than the target.' }, 400);
      }
      goalEnough = enough;
    }
  }

  const startDate = todayInTimezone(me.timezone ?? 'UTC');
  const end = readEnd(body, startDate);
  if ('error' in end) return c.json({ error: end.error }, 400);
  const { endDate, endIsFixed } = end;
  if (type === 'once' && endDate === null) {
    return c.json({ error: 'A one-time pact needs a last day.' }, 400);
  }
  if (type === 'frequency' && endDate !== null) {
    const days = dueDaysThrough({ type, startDate, endDate, daysOfWeek }, endDate).length;
    if (days === 0) {
      return c.json({ error: 'None of the chosen weekdays come before the last day.' }, 400);
    }
    const misses = body.missesAllowed;
    if (misses !== undefined && misses !== null) {
      if (typeof misses !== 'number' || !Number.isInteger(misses) || misses < 0) {
        return c.json({ error: 'missesAllowed must be a whole number, 0 or more.' }, 400);
      }
      // The phone may count one day more than we do around midnight, so too many is not an error.
      missesAllowed = Math.min(misses, days - 1);
    }
  }

  // Tint is client-chosen at creation; renderers apply their own modulo.
  let tintIndex = 0;
  if (body.tintIndex !== undefined) {
    if (typeof body.tintIndex !== 'number' || !Number.isInteger(body.tintIndex) || body.tintIndex < 0) {
      return c.json({ error: 'tintIndex must be a non-negative integer.' }, 400);
    }
    tintIndex = body.tintIndex;
  }

  if (typeof body.keeperUserId !== 'string' || body.keeperUserId.length === 0) {
    return c.json({ error: 'A pact needs a keeper.' }, 400);
  }
  const keeperUserId = body.keeperUserId;
  if (keeperUserId === me.id) {
    return c.json({ error: 'You can’t witness yourself — that’s the whole point.' }, 400);
  }

  // Commitment-time guard (ADR-0007): the keeper must be a live accepted
  // friend at this moment. Pending, declined, blocked and soft-deleted bonds
  // all fail — "every keeper is a friend" holds at every point of commitment.
  if (!(await hasLiveAcceptedFriendship(me.id, keeperUserId))) {
    return c.json({ error: 'Your keeper must be an accepted friend.' }, 400);
  }

  const row = await db.transaction(async (tx) => {
    const [created] = await tx.insert(pacts).values({
      creatorUserId: me.id,
      keeperUserId,
      title,
      description,
      type,
      // A mutual pact begins as a Proposal: pending until the Partner
      // accepts. Only mutual pacts ever carry the pending status.
      status: isMutual ? 'pending' : 'active',
      startDate,
      endDate,
      endIsFixed,
      daysOfWeek,
      missesAllowed,
      goalTarget,
      goalUnit,
      goalEnough,
      isMutual,
      mutualPactId: isMutual ? randomUUID() : null,
      tintIndex,
    }).returning();
    await notify(tx, {
      userId: keeperUserId,
      copy: (isMutual ? copy.pactProposed : copy.keeperNamed)(me.name, title, endDate),
      pactId: created.id,
      friendId: me.id,
    });
    return created;
  });

  return c.json({ pact: wirePact(row) }, 201);
});

/** Ten years: "choose the length yourself", with a ceiling so a slip of the finger can't make a pact of 3000 years. */
const MAX_DAYS = 3650;

/** The chosen end of a new pact, from `endDate` or `durationDays`. */
function readEnd(
  body: { endDate?: unknown; durationDays?: unknown },
  startDate: string
): { endDate: string | null; endIsFixed: boolean } | { error: string } {
  if (body.endDate === null) return { endDate: null, endIsFixed: true };
  if (body.endDate !== undefined) {
    if (!isDateKey(body.endDate)) return { error: 'endDate must be YYYY-MM-DD, or null for no end.' };
    const span = daySpanOfKeys(startDate, body.endDate);
    if (span < 0) return { error: 'The last day has already passed.' };
    if (span >= MAX_DAYS) return { error: 'A pact can last ten years at most. Choose no end date instead.' };
    return { endDate: body.endDate, endIsFixed: true };
  }
  const days = body.durationDays;
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
    return { error: `Send endDate, or durationDays from 1 to ${MAX_DAYS}.` };
  }
  return { endDate: addDaysToKey(startDate, days - 1), endIsFixed: false };
}

/** Load a pact by id, or null when missing or soft-deleted (both 404). */
async function loadLivePact(id: string): Promise<PactRow | null> {
  if (!isUuid(id)) return null;
  const [row] = await db.select().from(pacts).where(eq(pacts.id, id)).limit(1);
  if (!row || row.deletedAt) return null;
  return row;
}

/**
 * POST /pacts/:id/accept — KEEPER of the pending row only: the authorization
 * falls out of the row shape (creator = proposer, keeper = Partner), so the
 * proposer and any outsider are 403 alike. Only a pending Proposal can be
 * answered (409 otherwise), and consent must rest on a live bond: an
 * accepted friendship is required AT THIS MOMENT (ADR-0007) — a proposal
 * between an unfriended pair is unacceptable (409) and simply revives when
 * the pair re-adds; no sweep code, the guard is the whole mechanism.
 *
 * The transaction materializes the mutual pact: it inserts the Partner's
 * twin (same terms, same `mutualPactId`, roles swapped) and flips the
 * pending row active — one commit, so the pair can never end up half born.
 * Dates re-anchor to the moment of consent: start = today in the ACCEPTER's
 * stored IANA timezone. An end given as a length keeps its span; an end given
 * as a date (or no end) stays as proposed, because "until 31 January" is part
 * of what was agreed (ADR-0032). Both twins carry the same re-anchored keys (each partner meets
 * deadlines in their own local day) — the Partner never wakes up already on
 * day 3 of 30, and the proposer accrued nothing while it hung pending.
 */
pactRoutes.post('/:id/accept', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);

  const row = await loadLivePact(c.req.param('id'));
  if (!row) return c.json({ error: 'Not found' }, 404);
  if (row.keeperUserId !== me.id) return c.json({ error: 'Forbidden' }, 403);
  if (row.status !== 'pending') {
    return c.json({ error: 'Only a pending proposal can be accepted.' }, 409);
  }
  // 409, not 403: the caller is the right person — the *bond* is in the
  // wrong state, and re-adding the friend makes this very call succeed.
  if (!(await hasLiveAcceptedFriendship(row.creatorUserId, me.id))) {
    return c.json({ error: 'You can only accept a proposal from a current friend.' }, 409);
  }

  const startDate = todayInTimezone(me.timezone ?? 'UTC');
  const endDate =
    row.endIsFixed || row.endDate === null
      ? row.endDate
      : addDaysToKey(startDate, daySpanOfKeys(row.startDate, row.endDate));
  const nothingLeft =
    endDate !== null &&
    (endDate < startDate ||
      (row.type === 'frequency' &&
        dueDaysThrough({ ...row, startDate, endDate }, endDate).length === 0));
  if (nothingLeft) {
    return c.json({ error: 'The last day of this pact has passed.', code: 'expired' }, 409);
  }
  const now = new Date();

  // The flip is conditional on the row STILL being pending, so a concurrent
  // answer (double-tap accept, or a decline racing in) can never materialize
  // a second twin: whoever loses the race updates zero rows and inserts
  // nothing. The read-then-guard above already reported friendlier errors
  // for the common paths.
  let materialized = false;
  await db.transaction(async (tx) => {
    const flipped = await tx
      .update(pacts)
      .set({ status: 'active', startDate, endDate, updatedAt: now })
      .where(and(eq(pacts.id, row.id), eq(pacts.status, 'pending')))
      .returning({ id: pacts.id });
    if (flipped.length === 0) return;
    await tx.insert(pacts).values({
      creatorUserId: me.id,
      keeperUserId: row.creatorUserId,
      title: row.title,
      description: row.description,
      type: row.type,
      status: 'active',
      startDate,
      endDate,
      endIsFixed: row.endIsFixed,
      daysOfWeek: row.daysOfWeek,
      missesAllowed: row.missesAllowed,
      goalTarget: row.goalTarget,
      goalUnit: row.goalUnit,
      goalEnough: row.goalEnough,
      isMutual: true,
      mutualPactId: row.mutualPactId,
      tintIndex: row.tintIndex,
    });
    await notify(tx, {
      userId: row.creatorUserId,
      copy: copy.pactAccepted(me.name, row.title),
      pactId: row.id,
      friendId: me.id,
    });
    await markRead(tx, { userId: me.id, type: 'pact_proposed', pactId: row.id });
    materialized = true;
  });
  if (!materialized) {
    return c.json({ error: 'Only a pending proposal can be accepted.' }, 409);
  }
  return c.json({ ok: true });
});

/**
 * POST /pacts/:id/decline — KEEPER of the pending row only (same row-shape
 * authorization as accept; proposer and outsiders are 403), pending rows
 * only (409 otherwise). No friendship requirement: refusing never needs a
 * live bond.
 *
 * `declined` is terminal and invisible: the tombstone stays on the books —
 * future re-proposal throttling needs it — but GET /pacts excludes it for
 * both sides, so it never reaches any client and appears in no Archive. A
 * fresh proposal for the same pair afterwards is allowed (ADR-0006).
 */
pactRoutes.post('/:id/decline', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);

  const row = await loadLivePact(c.req.param('id'));
  if (!row) return c.json({ error: 'Not found' }, 404);
  if (row.keeperUserId !== me.id) return c.json({ error: 'Forbidden' }, 403);
  if (row.status !== 'pending') {
    return c.json({ error: 'Only a pending proposal can be declined.' }, 409);
  }

  // Conditional on STILL pending, like accept's flip: a decline racing a
  // just-committed accept must not tombstone one half of a now-live pact.
  const declined = await db
    .update(pacts)
    .set({ status: 'declined', updatedAt: new Date() })
    .where(and(eq(pacts.id, row.id), eq(pacts.status, 'pending')))
    .returning({ id: pacts.id });
  if (declined.length === 0) {
    return c.json({ error: 'Only a pending proposal can be declined.' }, 409);
  }
  await markRead(db, { userId: me.id, type: 'pact_proposed', pactId: row.id });
  return c.json({ ok: true });
});

/**
 * POST /pacts/:id/cancel — CREATOR-ONLY, two meanings by status (the keeper
 * or Partner witnesses but holds no power over the row either way — 403):
 *
 * - pending → WITHDRAW: soft-delete. A proposal never bound anyone, so it
 *   leaves no visible record for either side — `cancelled` keeps meaning
 *   "a once-active contract, broken", and the Archive holds contracts that
 *   existed (ADR-0006).
 * - active → irreversible break: active → cancelled, and for a mutual twin
 *   the void CASCADES to the partner's active twin (a completed twin
 *   stands) — see lib/severance.ts, shared with the block mutation (#13).
 * - active goal that has come far enough → it was kept, so ending it finishes
 *   it: active → completed, and the partner's twin goes on, as when the target
 *   is reached (ADR-0034).
 *
 * Anything else is terminal already (409 — cancelled/completed/incomplete).
 */
pactRoutes.post('/:id/cancel', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);

  const row = await loadLivePact(c.req.param('id'));
  if (!row) return c.json({ error: 'Not found' }, 404);
  if (row.creatorUserId !== me.id) return c.json({ error: 'Forbidden' }, 403);

  if (row.status === 'pending') {
    // Conditional on STILL pending: a withdraw racing a just-committed
    // accept must not soft-delete one half of a now-live mutual pact.
    const now = new Date();
    const withdrawn = await db
      .update(pacts)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(pacts.id, row.id), eq(pacts.status, 'pending'), isNull(pacts.deletedAt)))
      .returning({ id: pacts.id });
    if (withdrawn.length === 0) {
      return c.json({ error: 'This proposal was already answered.' }, 409);
    }
    return c.json({ ok: true });
  }

  if (row.status !== 'active') {
    return c.json({ error: 'Only an active pact can be broken.' }, 409);
  }

  await db.transaction(async (tx) => {
    const pact = await lockPact(tx, row.id);
    if (pact?.status === 'active' && pact.type === 'goal') {
      const end = settle(pact, await entriesOf(tx, pact.id));
      if (end.status === 'completed') {
        await finish(tx, pact, end, new Date(), 'keeper');
        return;
      }
    }
    const { voidedIds } = await voidActivePact(tx, row);
    // A sweep or a second tap got there first: nothing was ended here.
    if (!voidedIds.includes(row.id)) return;
    await notify(tx, {
      userId: row.keeperUserId,
      copy: copy.pactVoided(me.name, row.title, voidedIds.length > 1),
      pactId: row.id,
      friendId: me.id,
    });
  });
  return c.json({ ok: true });
});

/** A check-in that was saved offline may arrive this late. */
const LATE_DAYS = 7;
/** A phone clock may run this far ahead of ours. */
const CLOCK_SKEW_MS = 5 * 60_000;

/**
 * POST /pacts/:id/check-ins — CREATOR-ONLY: answer one day, `completed` (kept)
 * or `failed` ("I didn't make it"). A frequency pact can miss each due day. A
 * one-time pact can miss only its last day, and that ends it. A goal can't miss.
 *
 * The day must be open (ADR-0012), with one opening: the app keeps a check-in
 * while the phone is offline and says "your run is saved". So `checkedAt`, the
 * moment of the tap, is trusted for seven days if the day was open then. Such
 * a late answer replaces a miss the Sweep wrote — never one the person
 * reported — and settles the pact again if it had ended (ADR-0032).
 *
 * Otherwise the first answer stands: a repeat returns it with `created: false`.
 */
pactRoutes.post('/:id/check-ins', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);

  let body: { date?: unknown; status?: unknown; progressValue?: unknown; checkedAt?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'A valid JSON body with a date is required.' }, 400);
  }

  const loaded = await loadLivePact(c.req.param('id'));
  if (!loaded) return c.json({ error: 'Not found' }, 404);
  if (loaded.creatorUserId !== me.id) return c.json({ error: 'Forbidden' }, 403);

  const { date } = body;
  if (!isDateKey(date)) return c.json({ error: 'date must be YYYY-MM-DD.' }, 400);
  const status = body.status ?? 'completed';
  if (status !== 'completed' && status !== 'failed') {
    return c.json({ error: 'status is completed or failed.' }, 400);
  }
  if (status === 'failed' && loaded.type === 'goal') {
    return c.json({ error: 'A goal pact can’t have a missed day.' }, 400);
  }
  let amount: number | null = null;
  if (loaded.type === 'goal') {
    const value = body.progressValue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      return c.json({ error: 'progressValue must be above 0.' }, 400);
    }
    amount = value;
  } else if (body.progressValue !== undefined && body.progressValue !== null) {
    return c.json({ error: 'Only a goal pact takes a progressValue.' }, 400);
  }
  let checkedAt: Date | null = null;
  if (body.checkedAt !== undefined && body.checkedAt !== null) {
    checkedAt = typeof body.checkedAt === 'string' ? new Date(body.checkedAt) : new Date(NaN);
    if (Number.isNaN(checkedAt.getTime())) {
      return c.json({ error: 'checkedAt must be an ISO time.' }, 400);
    }
  }

  const now = new Date();
  const timezone = me.timezone ?? 'UTC';
  const open = openDays(timezone, now);
  if (date > open[0]) {
    return c.json({ error: 'That day hasn’t started yet.', code: 'day_not_started' }, 409);
  }
  const late = !open.includes(date);
  if (late) {
    const age = checkedAt ? now.getTime() - checkedAt.getTime() : Infinity;
    const wasOpen =
      checkedAt !== null &&
      age >= -CLOCK_SKEW_MS &&
      age <= LATE_DAYS * 86_400_000 &&
      openDays(timezone, checkedAt).includes(date);
    if (!wasOpen) {
      return c.json({ error: 'That day has closed.', code: 'day_closed' }, 409);
    }
  }

  const result = await db.transaction(async (tx) => {
    const pact = await lockPact(tx, loaded.id);
    if (!pact) return { gone: true as const };

    const [existing] = (await entriesOf(tx, pact.id)).filter((e) => e.date === date);
    const correctable = existing?.bySweep === true && status === 'completed';
    if (existing && !(late && correctable)) return { checkIn: existing, pact, created: false };

    // A late answer may meet a pact that has settled; anything else needs a live one.
    const settled = pact.status === 'completed' || pact.status === 'incomplete';
    if (pact.status !== 'active' && !(late && settled)) {
      return { conflict: { error: 'This pact isn’t running.', code: 'not_active' } };
    }
    if (date < pact.startDate || (pact.endDate !== null && date > pact.endDate)) {
      return { conflict: { error: 'That day is outside the pact.', code: 'outside_pact' } };
    }
    if (pact.type === 'frequency' && !isDueDay(pact, date)) {
      return { conflict: { error: 'Nothing is due that day.', code: 'not_a_due_day' } };
    }
    if (pact.type === 'once' && status === 'failed' && date !== pact.endDate) {
      return { conflict: { error: 'There’s still time to do it.', code: 'not_a_due_day' } };
    }
    if (isReached(pact, await entriesOf(tx, pact.id))) {
      return { conflict: { error: 'This pact is already finished.', code: 'not_active' } };
    }

    const [checkIn] = existing
      ? await tx
          .update(checkIns)
          .set({ status, bySweep: false })
          .where(eq(checkIns.id, existing.id))
          .returning()
      : await tx
          .insert(checkIns)
          .values({ pactId: pact.id, userId: me.id, date, status, progressValue: amount, timezone })
          .returning();
    const entries = await entriesOf(tx, pact.id);

    if (status === 'failed' && pact.type === 'frequency') {
      await notifyMiss(tx, pact, me, [date], entries, now);
    } else if (existing && !(await withdrawMissNotice(tx, pact.id, date))) {
      await notify(tx, {
        userId: pact.keeperUserId,
        copy: copy.missCorrected(me.name, pact.title, date),
        pactId: pact.id,
        friendId: me.id,
      });
    }

    const end = outcome(pact, entries, open);
    if (end && pact.status === 'active' && (isReached(pact, entries) || isGivenUp(pact, entries))) {
      return { checkIn, pact: await finish(tx, pact, end, now, 'keeper'), created: true };
    }
    if (end && settled) {
      // Same end, counted again. Nobody is told twice unless the outcome changed.
      if (end.status === pact.status) return { checkIn, pact, created: true };
      return { checkIn, pact: await finish(tx, pact, end, now, 'keeper'), created: true };
    }
    if (pact.type === 'goal') {
      await notify(tx, {
        userId: pact.keeperUserId,
        copy: copy.progressAdded(me.name, {
          title: pact.title,
          date,
          amount: amount!,
          total: totalProgress(entries),
          target: pact.goalTarget!,
          unit: pact.goalUnit!,
        }),
        pactId: pact.id,
        friendId: me.id,
      });
    }
    return { checkIn, pact, created: true };
  });

  if ('gone' in result) return c.json({ error: 'Not found' }, 404);
  if ('conflict' in result) return c.json(result.conflict, 409);
  return c.json(
    {
      checkIn: wireCheckIn(result.checkIn),
      pact: wirePact(result.pact),
      created: result.created,
    },
    result.created ? 201 : 200
  );
});

/**
 * POST /pacts/:id/nudge — KEEPER-ONLY, once per day (the creator's day), and
 * only while today still waits for an answer. The primary key on `nudges` is
 * the once-a-day rule, so two quick taps send one.
 */
pactRoutes.post('/:id/nudge', async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'Unauthorized' }, 401);

  const row = await loadLivePact(c.req.param('id'));
  if (!row) return c.json({ error: 'Not found' }, 404);
  if (row.keeperUserId !== me.id) return c.json({ error: 'Forbidden' }, 403);
  if (row.status !== 'active') {
    return c.json({ error: 'This pact isn’t running.', code: 'not_active' }, 409);
  }

  const [creator] = await db.select().from(user).where(eq(user.id, row.creatorUserId));
  const today = todayInTimezone(creator.timezone ?? 'UTC');
  const answered = (await entriesOf(db, row.id)).some((e) => e.date === today);
  const inTerm = today >= row.startDate && (row.endDate === null || today <= row.endDate);
  if (answered || !inTerm || (row.type === 'frequency' && !isDueDay(row, today))) {
    return c.json({ error: 'Nothing is open today.', code: 'nothing_open' }, 409);
  }

  const sent = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(nudges)
      .values({ pactId: row.id, date: today })
      .onConflictDoNothing()
      .returning();
    if (inserted.length === 0) return false;
    await notify(tx, {
      userId: row.creatorUserId,
      copy: copy.nudge(me.name, row.title),
      pactId: row.id,
      friendId: me.id,
    });
    return true;
  });
  if (!sent) return c.json({ error: 'One nudge a day.', code: 'already_nudged' }, 409);
  return c.json({ ok: true });
});
