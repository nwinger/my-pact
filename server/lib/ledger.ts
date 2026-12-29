import type { pacts } from '../db/schema';
import { addDaysToKey, weekdayOfKey } from './dates';

/**
 * The accountability rules, pure (ADR-0012, ADR-0013). The Sweep and the
 * check-in route run them; nothing else decides what a missed day or a
 * finished pact is.
 */

export type PactRow = typeof pacts.$inferSelect;
export type Entry = { date: string; status: 'completed' | 'failed'; progressValue: number | null };
export type Outcome = { status: 'completed' | 'incomplete'; kept: number; days: number; total: number };

type Term = Pick<PactRow, 'type' | 'startDate' | 'endDate' | 'daysOfWeek'>;
type Limits = Pick<PactRow, 'missesAllowed' | 'goalTarget' | 'goalEnough'>;

/** Whether a check-in is owed on this day. Only frequency pacts owe days. */
export function isDueDay(pact: Term, key: string): boolean {
  if (pact.type !== 'frequency') return false;
  if (key < pact.startDate || (pact.endDate !== null && key > pact.endDate)) return false;
  return pact.daysOfWeek === null || pact.daysOfWeek.includes(weekdayOfKey(key));
}

/** Every due day from the start through `last`, oldest first. */
export function dueDaysThrough(pact: Term, last: string): string[] {
  const end = pact.endDate !== null && pact.endDate < last ? pact.endDate : last;
  const days: string[] = [];
  for (let key = pact.startDate; key <= end; key = addDaysToKey(key, 1)) {
    if (isDueDay(pact, key)) days.push(key);
  }
  return days;
}

/** The newest closed day: the one before the oldest open day. */
export function lastClosedDay(open: string[]): string {
  return addDaysToKey(open[open.length - 1], -1);
}

/** Closed due days that nothing is recorded for: these are the new misses. */
export function unrecordedMisses(pact: Term, entries: Entry[], open: string[]): string[] {
  const recorded = new Set(entries.map((e) => e.date));
  return dueDaysThrough(pact, lastClosedDay(open)).filter((key) => !recorded.has(key));
}

export function totalProgress(entries: Entry[]): number {
  const sum = entries.reduce(
    (total, e) => total + (e.status === 'completed' ? (e.progressValue ?? 0) : 0),
    0
  );
  // 0.1 + 0.2 must reach a target of 0.3
  return Math.round(sum * 1e6) / 1e6;
}

/**
 * What it takes for the pact to count as kept (ADR-0034). When nobody chose,
 * one due day in five may be missed, and a goal asks for all of it. Null where
 * there is no limit to speak of.
 *
 * A proposal with a fixed end can start later than it was made and have fewer
 * days, so a chosen number is held below the days there are.
 */
export function limit(pact: Term & Limits): { missesAllowed: number | null; goalEnough: number | null } {
  if (pact.type === 'goal') return { missesAllowed: null, goalEnough: pact.goalEnough ?? pact.goalTarget };
  if (pact.type === 'once' || pact.endDate === null) return { missesAllowed: null, goalEnough: null };
  const days = dueDaysThrough(pact, pact.endDate).length;
  const allowed = pact.missesAllowed ?? Math.floor(days / 5);
  return { missesAllowed: Math.max(0, Math.min(allowed, days - 1)), goalEnough: null };
}

/** Whether what is recorded already finishes the pact, whatever the date. */
export function isReached(pact: Pick<PactRow, 'type' | 'goalTarget'>, entries: Entry[]): boolean {
  if (pact.type === 'once') return entries.some((e) => e.status === 'completed');
  if (pact.type === 'goal') return pact.goalTarget !== null && totalProgress(entries) >= pact.goalTarget;
  return false;
}

/** Whether the person has said that a one-time pact didn't happen. That ends it before its last day closes. */
export function isGivenUp(pact: Pick<PactRow, 'type'>, entries: Entry[]): boolean {
  return pact.type === 'once' && entries.some((e) => e.status === 'failed');
}

/** How the pact ended, or null while it still runs. */
export function outcome(pact: Term & Limits, entries: Entry[], open: string[]): Outcome | null {
  const over = pact.endDate !== null && pact.endDate <= lastClosedDay(open);
  return over || isReached(pact, entries) || isGivenUp(pact, entries) ? settle(pact, entries) : null;
}

/** What the record comes to if the pact stops here. */
export function settle(pact: Term & Limits, entries: Entry[]): Outcome {
  const kept = entries.filter((e) => e.status === 'completed').length;
  const total = totalProgress(entries);
  const { missesAllowed, goalEnough } = limit(pact);
  let days = 0;
  let isKept = isReached(pact, entries);
  if (pact.type === 'goal') isKept = goalEnough !== null && total >= goalEnough;
  if (pact.type === 'frequency' && pact.endDate !== null) {
    days = dueDaysThrough(pact, pact.endDate).length;
    // No due day at all can't be created, but an old row could hold it: nothing was owed.
    isKept = days - kept <= missesAllowed!;
  }
  return { status: isKept ? 'completed' : 'incomplete', kept, days, total };
}

/** How many of the latest recorded days in a row were missed. */
export function missesInARow(entries: Entry[]): number {
  const newestFirst = [...entries].sort((a, b) => (a.date < b.date ? 1 : -1));
  const firstKept = newestFirst.findIndex((e) => e.status === 'completed');
  return firstKept === -1 ? newestFirst.length : firstKept;
}
