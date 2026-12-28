import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { vi } from 'vitest';

/**
 * Stands in for Apple and Google on the network: publishes our own signing
 * key where Better Auth looks for theirs, and answers Apple's token calls.
 * Everything on our side of the wire is the real code.
 */
const keys = await generateKeyPair('RS256', { extractable: true });
const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };

export type AppleCall = { path: string; form: Record<string, string> };

export function fakeProviders() {
  const calls: AppleCall[] = [];
  const state = { appleDown: false };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === '/auth/keys' || url.pathname === '/oauth2/v3/certs') return json({ keys: [jwk] });
    if (url.host === 'appleid.apple.com') {
      calls.push({ path: url.pathname, form: Object.fromEntries(new URLSearchParams(String(init?.body))) });
      if (state.appleDown) return json({ error: 'invalid_grant' }, 400);
      return url.pathname === '/auth/token'
        ? json({ refresh_token: 'apple-refresh', access_token: 'apple-access' })
        : new Response(null, { status: 200 });
    }
    throw new Error(`Unexpected request to ${url}`);
  });
  return { calls, state };
}

export async function idToken(
  provider: 'apple' | 'google',
  claims: { sub: string; email: string; [claim: string]: unknown },
  options: { audience?: string; issuedAt?: number } = {}
): Promise<string> {
  const iat = options.issuedAt ?? Math.floor(Date.now() / 1000);
  return new SignJWT({ email_verified: true, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuer(provider === 'apple' ? 'https://appleid.apple.com' : 'https://accounts.google.com')
    .setAudience(options.audience ?? (provider === 'apple' ? 'app.test.pact' : 'google-ios'))
    .setIssuedAt(iat)
    .setExpirationTime(iat + 3600)
    .sign(keys.privateKey);
}
