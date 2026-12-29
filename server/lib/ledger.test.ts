import { describe, expect, it } from 'vitest';

import { addDaysToKey, instantOf, isDateKey, openDays, weekdayOfKey } from './dates';
import { type Entry, isReached, limit, missesInARow, outcome, settle, unrecordedMisses } from './ledger';

const ALL = [0, 1, 2, 3, 4, 5, 6];
const kept = (date: string, progressValue: number | null = null): Entry => ({
  date,
  status: 'completed',
  progressValue,
});
const missed = (date: string): Entry => ({ date, status: 'failed', progressValue: null });
const pact = (over: Record<string, unknown> = {}) => ({
  type: 'frequency' as 'frequency' | 'goal' | 'once',
  startDate: '2027-03-01', // a Monday
  endDate: '2027-03-10' as string | null,
  daysOfWeek: ALL as number[] | null,
  missesAllowed: null as number | null,
  goalTarget: null as number | null,
  goalEnough: null as number | null,
  ...over,
});

describe('open days', () => {
  it.each(['UTC', 'Pacific/Auckland', 'America/Los_Angeles', 'Asia/Kolkata', 'Europe/Oslo'])(
    'keeps yesterday open until 00:30 in %s',
    (zone) => {
      const at = (time: string) => openDays(zone, instantOf('2027-03-05', time, zone));
      expect(at('23:59')).toEqual(['2027-03-05']);
      expect(at('00:00')).toEqual(['2027-03-05', '2027-03-04']);
      expect(at('00:29')).toEqual(['2027-03-05', '2027-03-04']);
      expect(at('00:30')).toEqual(['2027-03-05']);
    }
  );

  it('finds the right instant on both sides of a clock change', () => {
    // Oslo goes to summer time on 28 March 2027 at 02:00.
    expect(instantOf('2027-03-28', '00:15', 'Europe/Oslo').toISOString()).toBe('2027-03-27T23:15:00.000Z');
    expect(instantOf('2027-03-28', '12:00', 'Europe/Oslo').toISOString()).toBe('2027-03-28T10:00:00.000Z');
  });

  it('falls back to UTC on a time zone that does not exist', () => {
    expect(openDays('Mars/Olympus', new Date('2027-03-05T12:00:00Z'))).toEqual(['2027-03-05']);
  });

  it('knows weekdays and real days', () => {
    expect(weekdayOfKey('2027-03-01')).toBe(1);
    expect(isDateKey('2028-02-29')).toBe(true);
    for (const bad of ['2027-02-29', '2027-3-1', '', null, 20270301]) expect(isDateKey(bad)).toBe(false);
  });
});

describe('misses', () => {
  it('are the closed due days with nothing recorded, never an open day', () => {
    expect(unrecordedMisses(pact(), [kept('2027-03-02')], ['2027-03-04'])).toEqual(['2027-03-01', '2027-03-03']);
    // 00:10 on the 4th: the 3rd can still be kept
    expect(unrecordedMisses(pact(), [], ['2027-03-04', '2027-03-03'])).toEqual(['2027-03-01', '2027-03-02']);
  });

  it('skip days that are not chosen, and stop at the last day', () => {
    expect(unrecordedMisses(pact({ daysOfWeek: [1, 3] }), [], ['2027-04-01'])).toEqual([
      '2027-03-01',
      '2027-03-03',
      '2027-03-08',
      '2027-03-10',
    ]);
  });

  it('reach back over the whole pact, also without an end', () => {
    const open = [addDaysToKey('2027-03-01', 400)];
    expect(unrecordedMisses(pact({ endDate: null }), [], open)).toHaveLength(400);
  });

  it('do not exist for goals and one-time pacts', () => {
    for (const type of ['goal', 'once']) expect(unrecordedMisses(pact({ type }), [], ['2027-04-01'])).toEqual([]);
  });

  it('count in a row from the newest day', () => {
    expect(missesInARow([missed('2027-03-03'), kept('2027-03-01'), missed('2027-03-02')])).toBe(2);
    expect(missesInARow([missed('2027-03-01'), kept('2027-03-02')])).toBe(0);
  });
});

describe('outcome', () => {
  const days = (n: number) => Array.from({ length: n }, (_, i) => kept(addDaysToKey('2027-03-01', i)));
  const after = ['2027-03-12'];

  it('settles a frequency pact when the last day has closed, at 80 % when nobody chose', () => {
    expect(outcome(pact(), days(8), after)).toEqual({ status: 'completed', kept: 8, days: 10, total: 0 });
    expect(outcome(pact(), days(7), after)?.status).toBe('incomplete');
    expect(outcome(pact(), days(10), ['2027-03-10'])).toBeNull();
    expect(outcome(pact(), days(9), ['2027-03-11', '2027-03-10'])).toBeNull();
  });

  it('never ends a pact without an end', () => {
    expect(outcome(pact({ endDate: null }), days(300), ['2028-03-01'])).toBeNull();
  });

  it('ends a goal at its target or its last day, and adds decimals like a person does', () => {
    const goal = pact({ type: 'goal', goalTarget: 0.3 });
    const sum = [kept('2027-03-01', 0.1), kept('2027-03-02', 0.2)];
    expect(isReached(goal, sum)).toBe(true);
    expect(outcome(goal, sum, ['2027-03-02'])?.status).toBe('completed');
    expect(outcome(goal, sum.slice(1), ['2027-03-05'])).toBeNull();
    expect(outcome(goal, sum.slice(1), after)).toMatchObject({ status: 'incomplete', total: 0.2 });
  });

  it('keeps a goal from the chosen number on, but runs until the target or the last day', () => {
    const goal = pact({ type: 'goal', goalTarget: 40, goalEnough: 30 });
    const sum = [kept('2027-03-01', 30)];
    expect(outcome(goal, sum, ['2027-03-05'])).toBeNull();
    expect(outcome(goal, sum, after)?.status).toBe('completed');
    expect(outcome(goal, [kept('2027-03-01', 29.5)], after)?.status).toBe('incomplete');
    expect(settle(goal, sum)).toMatchObject({ status: 'completed', total: 30 });
  });

  it('ends a one-time pact when it is done or too late', () => {
    const once = pact({ type: 'once' });
    expect(outcome(once, [], ['2027-03-05'])).toBeNull();
    expect(outcome(once, [kept('2027-03-05')], ['2027-03-05'])?.status).toBe('completed');
    expect(outcome(once, [], after)?.status).toBe('incomplete');
  });

  it('ends a one-time pact when the person says it didn’t happen, and no other shape', () => {
    const miss = [missed('2027-03-10')];
    expect(outcome(pact({ type: 'once' }), miss, ['2027-03-10'])?.status).toBe('incomplete');
    expect(outcome(pact(), miss, ['2027-03-10'])).toBeNull();
  });
});

describe('the limit', () => {
  const after = ['2028-12-31'];
  const days = (n: number) => Array.from({ length: n }, (_, i) => kept(addDaysToKey('2027-03-01', i)));

  it('is what 80 % was, for pacts where nobody chose', () => {
    for (let n = 1; n <= 366; n++) {
      const p = pact({ endDate: addDaysToKey('2027-03-01', n - 1) });
      const need = n - limit(p).missesAllowed!;
      expect([need / n >= 0.8, (need - 1) / n >= 0.8], `${n} days`).toEqual([true, false]);
    }
  });

  it('is the number of misses someone chose, down to none', () => {
    for (const [allowed, enough] of [[0, 10], [3, 7], [9, 1]]) {
      const p = pact({ missesAllowed: allowed });
      expect(limit(p)).toEqual({ missesAllowed: allowed, goalEnough: null });
      expect(outcome(p, days(enough), after)?.status).toBe('completed');
      expect(outcome(p, days(enough - 1), after)?.status).toBe('incomplete');
    }
  });

  it('always leaves a day to keep, also when a proposal starts late', () => {
    expect(limit(pact({ missesAllowed: 9, startDate: '2027-03-08' })).missesAllowed).toBe(2);
    expect(limit(pact({ missesAllowed: 9, startDate: '2027-03-10' })).missesAllowed).toBe(0);
  });

  it('is all of a goal when nobody chose, and nothing where there is no limit', () => {
    expect(limit(pact({ type: 'goal', goalTarget: 40 }))).toEqual({ missesAllowed: null, goalEnough: 40 });
    expect(limit(pact({ type: 'goal', goalTarget: 40, goalEnough: 30 })).goalEnough).toBe(30);
    for (const over of [{ type: 'once' }, { endDate: null }]) {
      expect(limit(pact(over))).toEqual({ missesAllowed: null, goalEnough: null });
    }
  });
});
