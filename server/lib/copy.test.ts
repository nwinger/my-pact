import { describe, expect, it } from 'vitest';

import { copy } from './notification-copy';
import { TINT_COUNT, tintFor } from './tint';
import { normalizeUsername, providedName } from './username';

describe('inbox sentences', () => {
  const line = (c: { title: string; body: string }) => `${c.title} | ${c.body}`;
  const facts = {
    title: 'Run',
    pactType: 'frequency' as 'frequency' | 'goal' | 'once',
    reached: true,
    kept: 27,
    days: 30,
    total: 0,
    target: null as number | null,
    enough: null as number | null,
    unit: null as string | null,
  };

  it('read well in every shape', () => {
    expect(line(copy.keeperNamed('Ida', 'Read', '2027-01-31'))).toBe('Ida wants you to hold them to it | Read, until 31 January');
    expect(line(copy.pactProposed('Ida', 'Read', null))).toBe('Ida wants to do it with you | Read, with no end date');
    expect(line(copy.missed('Ida', 'Run', ['2027-01-03'], 1))).toBe('Ida missed a day | Run, 3 January');
    expect(line(copy.missed('Ida', 'Run', ['2027-01-03'], 2))).toBe('Ida missed a day | Run, second in a row');
    expect(line(copy.missed('Ida', 'Run', ['2027-01-02', '2027-01-03'], 12))).toBe('Ida missed 2 days | Run, the last on 3 January');
    expect(line(copy.progressAdded('Ida', { title: 'Swim', date: '2027-01-03', amount: 1.5, total: 27.5, target: 40, unit: 'km' }))).toBe('Ida added 1.5 km | Swim, 27.5 of 40 km so far');
    expect(line(copy.friendLeft('Ida', []))).toBe('Ida left Pact | They deleted their account.');
    expect(line(copy.friendLeft('Ida', ['Run', 'Swim']))).toBe('Ida left Pact | They deleted their account, so this ended today: Run, Swim.');
  });

  it('count a finished pact without judging it', () => {
    expect(line(copy.pactFinished('creator', 'Ida', facts))).toBe('Run is over | 27 of 30 days kept.');
    expect(line(copy.pactFinished('keeper', 'Ida', facts))).toBe('Ida’s pact is over | Run. 27 of 30 days kept.');
    const goal = { ...facts, pactType: 'goal' as const, total: 40, target: 40, unit: 'km' };
    expect(line(copy.pactFinished('keeper', 'Ida', goal))).toBe('Ida got there | Run. 40 of 40 km.');
    expect(line(copy.pactFinished('creator', 'Ida', { ...goal, reached: false, total: 12 }))).toBe('Run is over | Run. 12 of 40 km.');
    const short = { ...goal, enough: 30, total: 32.5 };
    expect(line(copy.pactFinished('keeper', 'Ida', short))).toBe('Ida’s pact is over | Run. 32.5 of 40 km, and 30 was enough.');
    const once = { ...facts, pactType: 'once' as const };
    expect(line(copy.pactFinished('keeper', 'Ida', once))).toBe('Ida did it | Run');
    expect(line(copy.pactFinished('creator', 'Ida', { ...once, reached: false }))).toBe('Time is up for you | Run');
  });
});

describe('names and colours', () => {
  it('trims names, counts letters rather than bytes, and keeps "deleted" free', () => {
    expect(normalizeUsername('  Nicklas   W. ')).toEqual({ name: 'Nicklas W.' });
    expect(normalizeUsername('小林さ')).toEqual({ name: '小林さ' });
    expect(normalizeUsername('👋👋👋')).toEqual({ name: '👋👋👋' });
    for (const bad of ['Al', 'x'.repeat(51), 'a\u0000bc', 'Deleted', 7]) expect(normalizeUsername(bad)).toHaveProperty('error');
  });

  it('takes the first provided name that fits, and never invents one', () => {
    expect(providedName('Al', 'Al Berg')).toBe('Al Berg');
    expect(providedName(undefined, '')).toBe('');
  });

  it('deals one colour per address', () => {
    expect(tintFor(' A@x.com')).toBe(tintFor('a@X.com'));
    const seen = new Set(Array.from({ length: 50 }, (_, i) => tintFor(`person${i}@example.com`)));
    expect(seen.size).toBe(TINT_COUNT);
  });
});
