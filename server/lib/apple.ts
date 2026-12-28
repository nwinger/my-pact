import { SignJWT, decodeJwt, importPKCS8 } from 'jose';

import { env } from '../env';

const APPLE = 'https://appleid.apple.com';

function config() {
  if (!env.apple) throw new Error('Sign in with Apple is not set up.');
  return env.apple;
}

/** Audiences we accept Apple ID tokens for: the iPhone app, and the web flow Android uses. */
export function appleAudiences(): string[] {
  const { bundleId, servicesId } = config();
  return servicesId ? [bundleId, servicesId] : [bundleId];
}

/** Apple's client secret is a JWT we sign ourselves; made per call, so nothing expires (ADR-0020). */
export async function appleClientSecret(clientId: string): Promise<string> {
  const { teamId, keyId, privateKey } = config();
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: keyId })
    .setIssuer(teamId)
    .setSubject(clientId)
    .setAudience(APPLE)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(await importPKCS8(privateKey, 'ES256'));
}

/** The client a token was made for: the app or the Services ID. Codes and revokes must name the same one. */
function clientOf(idToken: string): string {
  const { aud } = decodeJwt(idToken);
  const clientId = Array.isArray(aud) ? aud[0] : aud;
  if (!clientId || !appleAudiences().includes(clientId)) throw new Error('Unknown Apple client.');
  return clientId;
}

async function post(path: string, form: Record<string, string>): Promise<Response> {
  const res = await fetch(`${APPLE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Apple ${path} answered ${res.status}: ${await res.text()}`);
  return res;
}

/**
 * Trade the authorization code for a refresh token. We keep it for one
 * reason: Apple wants it back when the account is deleted. `redirectUri` is
 * for codes from the web flow.
 */
export async function exchangeAppleCode(input: {
  code: string;
  idToken: string;
  redirectUri?: string;
}): Promise<{ refreshToken: string; accessToken?: string }> {
  const clientId = clientOf(input.idToken);
  const res = await post('/auth/token', {
    grant_type: 'authorization_code',
    code: input.code,
    client_id: clientId,
    client_secret: await appleClientSecret(clientId),
    ...(input.redirectUri ? { redirect_uri: input.redirectUri } : {}),
  });
  const json = (await res.json()) as {
    refresh_token?: string;
    access_token?: string;
    id_token?: string;
  };
  if (!json.refresh_token) throw new Error('Apple sent no refresh token.');
  // The code must belong to the person in the ID token, not to somebody else.
  if (json.id_token && decodeJwt(json.id_token).sub !== decodeJwt(input.idToken).sub) {
    throw new Error('The Apple code and ID token are not from the same person.');
  }
  return { refreshToken: json.refresh_token, accessToken: json.access_token };
}

/** Tell Apple that the person no longer uses the app. Best effort: a failure is logged, never thrown. */
export async function revokeApple(account: {
  refreshToken: string | null;
  idToken: string | null;
}): Promise<void> {
  if (!env.apple || !account.refreshToken || !account.idToken) return;
  try {
    const clientId = clientOf(account.idToken);
    await post('/auth/revoke', {
      token: account.refreshToken,
      token_type_hint: 'refresh_token',
      client_id: clientId,
      client_secret: await appleClientSecret(clientId),
    });
  } catch (e) {
    console.error('Could not revoke the Apple token:', e);
  }
}
