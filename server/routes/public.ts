import { Hono } from 'hono';

import { env } from '../env';
import { canSendMail } from '../lib/mailer';
import { canPush } from '../lib/push';

/** Routes for people who aren't signed in. */
export const publicRoutes = new Hono();

/** GET /features — what this server can do right now, so an app never shows a dead button. */
publicRoutes.get('/features', (c) =>
  c.json({
    features: [
      'check_ins',
      'once',
      'open_end',
      'kept_limit',
      'nudge',
      'miss_notice',
      'delete_account',
      'sign_in_methods',
      ...(canPush() ? ['push'] : []),
      ...(canSendMail() ? ['password_reset'] : []),
      ...(env.apple ? ['apple'] : []),
      ...(env.apple?.servicesId ? ['apple_web'] : []),
      ...(env.googleClientIds.length > 0 ? ['google'] : []),
    ],
  })
);

/** GET /open/reset-password — where the mail points. It only hands the token to the app. */
publicRoutes.get('/open/reset-password', (c) => {
  const token = c.req.query('token') ?? '';
  // Better Auth's tokens are letters and digits; nothing else goes into the page.
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(token)) return c.text('This link isn’t complete.', 400);
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Cache-Control', 'no-store');
  return c.html(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Choose a new password</title>
<style>
  :root { color-scheme: light dark; --bg: #F1F1F7; --ink: #26223B; --sub: #555365; --btn: #26223B; --btnf: #FFFFFF }
  @media (prefers-color-scheme: dark) { :root { --bg: #14121B; --ink: #EEEEF4; --sub: #B7B5C4; --btn: #DDDCEB; --btnf: #14121B } }
  body { margin: 0; min-height: 100dvh; display: grid; align-content: center; gap: 16px; padding: 20px; box-sizing: border-box; max-width: 430px; margin-inline: auto; background: var(--bg); color: var(--ink); font: 500 16px/1.4 system-ui, sans-serif }
  h1 { margin: 0; font-size: 34px; line-height: 1.12; letter-spacing: -.02em }
  p { margin: 0; color: var(--sub) }
  a { display: grid; place-items: center; height: 58px; margin-top: 8px; border-radius: 29px; background: var(--btn); color: var(--btnf); font-size: 18px; font-weight: 700; text-decoration: none }
</style>
<h1>Choose a new password</h1>
<p>You do that in the app. If nothing happens, open this page on the phone where you have Pact.</p>
<a href="mypact://reset-password?token=${token}">Open Pact</a>
</html>`);
});
