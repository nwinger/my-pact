import { Hono } from 'hono';
import { bearerAuth } from 'hono/bearer-auth';

import { env } from '../env';
import { LAST_DAY, deliver } from '../lib/push';
import { sweepAll } from '../lib/sweep';

/**
 * Jobs that Vercel calls (vercel.json), behind CRON_SECRET (ADR-0021).
 * Reading pacts already sweeps, so this is for the days nobody looks in: it
 * closes them, and pushes that news and everything held back until now.
 */
export const cron = new Hono();

cron.use('*', async (c, next) => {
  if (!env.cronSecret) return c.json({ error: 'CRON_SECRET is not set.' }, 503);
  return bearerAuth({ token: env.cronSecret })(c, next);
});

cron.get('/sweep', async (c) => {
  const started = Date.now();
  const result = await sweepAll();
  const { pushed, failed: unpushed } = await deliver(LAST_DAY);
  const summary = { ...result, pushed, unpushed, durationMs: Date.now() - started };
  console.log('Sweep:', JSON.stringify(summary));
  // Vercel doesn't retry; the status only makes a failed run show as red.
  return c.json(summary, result.failed.length > 0 || unpushed > 0 ? 500 : 200);
});
