import { randomBytes } from 'node:crypto';

import { APIError } from 'better-auth/api';
import { and, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { SignJWT, jwtVerify } from 'jose';

import { APP_SCHEME, auth } from '../auth';
import { db } from '../db';
import { account, user } from '../db/schema';
import { env } from '../env';
import { createGrant, findLinked, readProof, tokensFor } from '../lib/identity';
import { providedName } from '../lib/username';
import { ownProfile } from './shared';

export const social = new Hono();

/**
 * POST /social/sign-in — sign in with Apple or Google, or make the account
 * the first time. Better Auth creates the user and the session; around it we
 * keep what it drops: Apple's refresh token, without which the account can't
 * be properly deleted (ADR-0020).
 */
social.post('/sign-in', async (c) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: 'A valid JSON body is required.' }, 400);

  const identity = await readProof(body);
  if ('status' in identity) {
    return c.json({ error: identity.error, code: identity.code }, identity.status);
  }

  const accountExists = () =>
    c.json(
      {
        error: 'That email already has an account.',
        code: 'account_exists',
        email: identity.email,
      },
      409
    );

  // Checked before Apple's code is spent: the app sends the same proof again
  // once the person has signed in with the password.
  if (!(await findLinked(identity))) {
    const [owner] = await db
      .select({ emailVerified: user.emailVerified })
      .from(user)
      .where(sql`lower(${user.email}) = ${identity.email}`);
    if (owner && !(owner.emailVerified && identity.emailVerified)) return accountExists();
  }

  const tokens = await tokensFor(identity);
  if ('status' in tokens) return c.json({ error: tokens.error, code: tokens.code }, tokens.status);

  const { firstName, lastName } = identity.name ?? {};
  let result;
  try {
    result = await auth.api.signInSocial({
      body: {
        provider: identity.provider,
        idToken: {
          token: identity.idToken,
          nonce: identity.nonce,
          user: { name: { firstName: providedName(firstName, `${firstName ?? ''} ${lastName ?? ''}`) } },
        },
      },
      headers: c.req.raw.headers,
      returnHeaders: true,
    });
  } catch (e) {
    if (!(e instanceof APIError)) throw e;
    if (e.body?.code === 'OAUTH_LINK_ERROR') return accountExists();
    return c.json({ error: 'That sign-in didn’t check out.', code: 'invalid_token' }, 401);
  }

  await db
    .update(account)
    .set({ ...tokens, updatedAt: new Date() })
    .where(and(eq(account.providerId, identity.provider), eq(account.accountId, identity.sub)));
  await identity.spend();

  const signedIn = result.response as { user: { id: string } };
  const [me] = await db.select().from(user).where(eq(user.id, signedIn.user.id));
  const token = result.headers.get('set-auth-token');
  if (token) c.header('set-auth-token', token);
  return c.json({ user: await ownProfile(me) });
});

// ── Apple on Android ────────────────────────────────────────────────────────
// Apple has no Android library, so the app opens Apple's page in a browser tab.
// The state is signed rather than stored: opening the page writes nothing.

const stateKey = new TextEncoder().encode(`apple-state:${env.authSecret}`);
const callbackUrl = `${env.baseUrl}/api/social/apple/callback`;

social.get('/apple/start', async (c) => {
  if (!env.apple?.servicesId) {
    return c.json({ error: 'That way in isn’t set up yet.', code: 'provider_unavailable' }, 503);
  }
  const challenge = c.req.query('challenge') ?? '';
  // base64url of a SHA-256 is always 43 characters
  if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) {
    return c.json({ error: 'challenge must be a base64url SHA-256.', code: 'bad_request' }, 400);
  }
  const nonce = randomBytes(16).toString('hex');
  const state = await new SignJWT({ challenge, nonce })
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('10m')
    .sign(stateKey);
  const query = new URLSearchParams({
    client_id: env.apple.servicesId,
    redirect_uri: callbackUrl,
    response_type: 'code id_token',
    response_mode: 'form_post',
    scope: 'name email',
    state,
    nonce,
  });
  // Apple reads "+" as a plus sign, not as a space.
  return c.redirect(`https://appleid.apple.com/auth/authorize?${query.toString().replaceAll('+', '%20')}`);
});

social.post('/apple/callback', async (c) => {
  const back = (query: Record<string, string>) =>
    c.redirect(`${APP_SCHEME}apple?${new URLSearchParams(query)}`, 303);
  const form = await c.req.parseBody();
  if (form.error) {
    return back({ error: form.error === 'user_cancelled_authorize' ? 'cancelled' : 'failed' });
  }
  const { state, code, id_token: idToken } = form;
  if (typeof state !== 'string' || typeof code !== 'string' || typeof idToken !== 'string') {
    return back({ error: 'failed' });
  }
  try {
    const { payload } = await jwtVerify(state, stateKey, { algorithms: ['HS256'] });
    const nonce = String(payload.nonce);
    const checked = await readProof({
      provider: 'apple',
      idToken,
      nonce,
      authorizationCode: code,
      name: readAppleUser(form.user),
    });
    if ('status' in checked) return back({ error: 'failed' });
    const grant = await createGrant({
      idToken,
      nonce,
      code,
      redirectUri: callbackUrl,
      challenge: String(payload.challenge),
      name: checked.name,
    });
    return back({ grant });
  } catch (e) {
    console.error('Apple callback failed:', e);
    return back({ error: 'failed' });
  }
});

/** Apple sends the name as JSON in the form, the first time only. */
function readAppleUser(value: unknown): unknown {
  if (typeof value !== 'string') return undefined;
  try {
    return (JSON.parse(value) as { name?: unknown }).name;
  } catch {
    return undefined;
  }
}
