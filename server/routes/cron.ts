import { Hono } from 'hono';
import { bearerAuth } from 'hono/bearer-auth';

import { env } from '../env';
import { sweepAll } from '../lib/sweep';

/**
 * Jobs that Vercel calls (vercel.json), behind CRON_SECRET (ADR-0021).
 * Reading pacts already sweeps, so this is for people whose friends don't
 * open the app: without it nobody would ever hear of their misses.
 */
export const cron = new Hono();

cron.use('*', async (c, next) => {
  if (!env.cronSecret) return c.json({ error: 'CRON_SECRET is not set.' }, 503);
  return bearerAuth({ token: env.cronSecret })(c, next);
});

cron.get('/sweep', async (c) => {
  const started = Date.now();
  const result = await sweepAll();
  const summary = { ...result, durationMs: Date.now() - started };
  console.log('Sweep:', JSON.stringify(summary));
  // Vercel doesn't retry; the status only makes a failed run show as red.
  return c.json(summary, result.failed.length > 0 ? 500 : 200);
});
