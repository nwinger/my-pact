import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';

import { auth } from './auth';
import type { AppEnv } from './context';
import { env } from './env';
import { canSendMail } from './lib/mailer';
import { deliver } from './lib/push';
import { cron } from './routes/cron';
import { friends } from './routes/friends';
import { notificationRoutes } from './routes/notifications';
import { pactRoutes } from './routes/pacts';
import { publicRoutes } from './routes/public';
import { pushRoutes } from './routes/push';
import { signInMethods } from './routes/sign-in-methods';
import { social } from './routes/social';
import { users } from './routes/users';

// Everything lives under /api: Vercel routes only api/ functions, so the
// catch-all api/[[...route]].ts serves the same paths in production that
// @hono/node-server serves locally.
export const app = new Hono<AppEnv>().basePath('/api');

if (env.dev) app.use(logger());

app.use(
  '*',
  cors({
    origin: env.corsOrigins,
    allowHeaders: ['Content-Type', 'Authorization'],
    // the bearer plugin returns the session token in this header on sign-in
    exposeHeaders: ['set-auth-token'],
    maxAge: 600,
  })
);

app.get('/health', (c) => c.json({ ok: true }));

// Registered above the session middleware: none of these have a session, and
// the cron secret must not be read as one.
app.route('/', publicRoutes);
app.route('/cron', cron);
app.route('/social', social);

// Say it plainly when mail isn't set up, the same for every address. Without
// this the answer would be "check your email" for a mail that never comes.
app.use('/auth/request-password-reset', async (c, next) => {
  if (!canSendMail()) {
    return c.json(
      { message: 'We can’t send email right now.', code: 'email_unavailable' },
      503
    );
  }
  await next();
});

// Better Auth owns /api/auth/* (its default basePath).
app.on(['POST', 'GET'], '/auth/*', (c) => {
  // Expo's native fetch sends the literal `Origin: null`, which Better Auth
  // rejects before its expo plugin can substitute the `expo-origin` scheme.
  // Drop it — a null origin carries no CSRF signal (native apps don't have
  // one), and browser clients always send a real origin that stays checked.
  const headers = c.req.raw.headers;
  if (headers.get('origin') === 'null') headers.delete('origin');
  return auth.handler(c.req.raw);
});

// Resolve the session (cookie or bearer) for everything else.
app.use('*', async (c, next) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  c.set('user', session?.user ?? null);
  c.set('session', session?.session ?? null);
  await next();
});

// What people do here is news to someone else. Its push goes out after the
// commit and before the answer, because Vercel may stop us once we have answered.
app.on('POST', ['/friends/*', '/pacts/*', '/users/me/delete'], async (c, next) => {
  await next();
  if (c.res.ok) await deliver();
});

app.route('/users', users);
app.route('/friends', friends);
app.route('/pacts', pactRoutes);
app.route('/notifications', notificationRoutes);
app.route('/push', pushRoutes);
app.route('/sign-in-methods', signInMethods);
