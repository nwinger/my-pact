import type { notificationType } from '../db/schema';

/**
 * Every sentence in the inbox, in one place (ADR-0023). Pure. Names are
 * written into the text as they were then. No relative days ("last night"):
 * the row may be read a week later.
 */

export type NotificationType = (typeof notificationType.enumValues)[number];
export type Copy = {
  type: NotificationType;
  title: string;
  body: string;
  data: Record<string, unknown>;
};

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const day = (key: string) => DAY.format(new Date(`${key}T00:00:00Z`));
const until = (endDate: string | null) => (endDate ? `until ${day(endDate)}` : 'with no end date');
const number = (n: number) => String(Math.round(n * 100) / 100);

function ordinal(n: number): string {
  const words = ['', '', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
  return words[n] ?? `number ${n}`;
}

export const copy = {
  friendRequest: (name: string): Copy => ({
    type: 'friend_request',
    title: `${name} wants to be friends`,
    body: 'Then you can make pacts together and hold each other to them.',
    data: { name },
  }),

  friendAccepted: (name: string): Copy => ({
    type: 'friend_accepted',
    title: `${name} said yes to being friends`,
    body: 'Now you can make a pact together.',
    data: { name },
  }),

  keeperNamed: (name: string, title: string, endDate: string | null): Copy => ({
    type: 'keeper_named',
    title: `${name} wants you to hold them to it`,
    body: `${title}, ${until(endDate)}`,
    data: { name, title, endDate },
  }),

  pactProposed: (name: string, title: string, endDate: string | null): Copy => ({
    type: 'pact_proposed',
    title: `${name} wants to do it with you`,
    body: `${title}, ${until(endDate)}`,
    data: { name, title, endDate },
  }),

  pactAccepted: (name: string, title: string): Copy => ({
    type: 'pact_accepted',
    title: `${name} said yes`,
    body: `${title} has started for both of you.`,
    data: { name, title },
  }),

  pactVoided: (name: string, title: string, yoursEnded: boolean): Copy => ({
    type: 'pact_voided',
    title: `${name} ended a pact`,
    body: yoursEnded ? `${title}. Yours ended with it.` : title,
    data: { name, title, yoursEnded },
  }),

  missed: (name: string, title: string, dates: string[], inARow: number): Copy => ({
    type: 'pact_breach',
    title: dates.length === 1 ? `${name} missed a day` : `${name} missed ${dates.length} days`,
    body:
      dates.length === 1 && inARow > 1
        ? `${title}, ${ordinal(inARow)} in a row`
        : `${title}, ${dates.length === 1 ? day(dates[0]) : `the last on ${day(dates[dates.length - 1])}`}`,
    data: { name, title, dates, inARow },
  }),

  missCorrected: (name: string, title: string, date: string): Copy => ({
    type: 'miss_corrected',
    title: `${name} did it after all`,
    body: `${title}, ${day(date)}. Their phone was offline.`,
    data: { name, title, date },
  }),

  progressAdded: (
    name: string,
    p: { title: string; date: string; amount: number; total: number; target: number; unit: string }
  ): Copy => ({
    type: 'progress_added',
    title: `${name} added ${number(p.amount)} ${p.unit}`,
    body: `${p.title}, ${number(p.total)} of ${number(p.target)} ${p.unit} so far`,
    data: { name, ...p },
  }),

  /** Neutral on purpose: it counts. The app says whether the pact was kept. */
  pactFinished: (
    to: 'creator' | 'keeper',
    /** the other person, seen from the one who reads it */
    name: string,
    p: {
      title: string;
      pactType: 'frequency' | 'goal' | 'once';
      reached: boolean;
      kept: number;
      days: number;
      total: number;
      target: number | null;
      /** from here on a goal counts as kept */
      enough: number | null;
      unit: string | null;
    }
  ): Copy => {
    const mine = to === 'creator';
    const base = { name, title: p.title, pactType: p.pactType, reached: p.reached };
    if (p.pactType === 'frequency') {
      return {
        type: 'pact_finished',
        title: mine ? `${p.title} is over` : `${name}’s pact is over`,
        body: `${mine ? '' : `${p.title}. `}${p.kept} of ${p.days} days kept.`,
        data: { ...base, kept: p.kept, days: p.days },
      };
    }
    if (p.pactType === 'goal') {
      const gotThere = p.target !== null && p.total >= p.target;
      const enough = p.reached && !gotThere ? `, and ${number(p.enough ?? 0)} was enough` : '';
      return {
        type: 'pact_finished',
        title: gotThere
          ? `${mine ? 'You' : name} got there`
          : mine
            ? `${p.title} is over`
            : `${name}’s pact is over`,
        body: `${p.title}. ${`${number(p.total)} of ${number(p.target ?? 0)} ${p.unit ?? ''}`.trim()}${enough}.`,
        data: { ...base, total: p.total, target: p.target, enough: p.enough, unit: p.unit },
      };
    }
    return {
      type: 'pact_finished',
      title: p.reached ? `${mine ? 'You' : name} did it` : `Time is up for ${mine ? 'you' : name}`,
      body: p.title,
      data: base,
    };
  },

  nudge: (name: string, title: string): Copy => ({
    type: 'nudge',
    title: `${name} gave you a nudge`,
    body: `${title} is still open today.`,
    data: { name, title },
  }),

  friendLeft: (name: string, titles: string[]): Copy => ({
    type: 'friend_left',
    title: `${name} left Pact`,
    body:
      titles.length === 0
        ? 'They deleted their account.'
        : `They deleted their account, so this ended today: ${titles.join(', ')}.`,
    data: { name, titles },
  }),
};
