import { createHash, randomBytes } from 'node:crypto';

import { and, eq, gt } from 'drizzle-orm';
import { decodeJwt } from 'jose';

import { auth } from '../auth';
import { db } from '../db';
import { account, verification } from '../db/schema';
import { env } from '../env';
import { exchangeAppleCode } from './apple';

/**
 * Who Apple or Google says the person is. One proof serves signing in, adding
 * a way in, and deleting the account (docs/api.md).
 */
export type Provider = 'apple' | 'google';
export type Identity = {
  provider: Provider;
  /** the provider's id for the person: the only thing that identifies them */
  sub: string;
  email: string;
  emailVerified: boolean;
  issuedAt: Date;
  idToken: string;
  nonce?: string;
  /** Apple only */
  code?: string;
  redirectUri?: string;
  name?: { firstName?: string; lastName?: string };
  /** forget a grant once it has done its job */
  spend: () => Promise<void>;
};
export type Refusal = { status: 400 | 401 | 409 | 502 | 503; error: string; code: string };

const INVALID: Refusal = { status: 401, error: 'That sign-in didn’t check out.', code: 'invalid_token' };

const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
const sha256 = (value: string) => createHash('sha256').update(value).digest('base64url');

function readName(value: unknown): Identity['name'] {
  if (typeof value !== 'object' || value === null) return undefined;
  const { firstName, lastName } = value as Record<string, unknown>;
  return { firstName: text(firstName), lastName: text(lastName) };
}

export async function readProof(body: Record<string, unknown>): Promise<Identity | Refusal> {
  const { provider } = body;
  if (provider !== 'apple' && provider !== 'google') {
    return { status: 400, error: 'provider is apple or google.', code: 'bad_request' };
  }
  if (provider === 'apple' ? !env.apple : env.googleClientIds.length === 0) {
    return { status: 503, error: 'That way in isn’t set up yet.', code: 'provider_unavailable' };
  }

  if (provider === 'apple' && body.grant !== undefined) {
    const grant = await openGrant(text(body.grant), text(body.verifier));
    if (!grant) return INVALID;
    return verify({ provider, ...grant });
  }

  const idToken = text(body.idToken);
  const nonce = text(body.nonce);
  const code = text(body.authorizationCode);
  if (!idToken || (provider === 'apple' && (!nonce || !code))) {
    return {
      status: 400,
      error:
        provider === 'apple'
          ? 'Apple needs idToken, nonce and authorizationCode.'
          : 'Google needs idToken.',
      code: 'bad_request',
    };
  }
  return verify({ provider, idToken, nonce, code, name: readName(body.name) });
}

async function verify(
  proof: Pick<Identity, 'provider' | 'idToken' | 'nonce' | 'code' | 'redirectUri' | 'name'> & {
    spend?: () => Promise<void>;
  }
): Promise<Identity | Refusal> {
  const { socialProviders } = await auth.$context;
  const provider = socialProviders.find((p) => p.id === proof.provider);
  // Signature, issuer, audience, age (an hour at most) and nonce.
  if (!provider?.verifyIdToken || !(await provider.verifyIdToken(proof.idToken, proof.nonce))) {
    return INVALID;
  }
  const claims = decodeJwt(proof.idToken);
  if (!claims.sub || typeof claims.email !== 'string' || !claims.iat) return INVALID;
  return {
    ...proof,
    sub: claims.sub,
    email: claims.email.toLowerCase(),
    // Apple has sent this both as a boolean and as a string.
    emailVerified: claims.email_verified === true || claims.email_verified === 'true',
    issuedAt: new Date(claims.iat * 1000),
    spend: proof.spend ?? (async () => {}),
  };
}

export type StoredTokens = {
  idToken: string;
  refreshToken?: string;
  accessToken?: string;
};

/** What to keep on the account row. For Apple this spends the code, so do it last. */
export async function tokensFor(identity: Identity): Promise<StoredTokens | Refusal> {
  if (identity.provider !== 'apple') return { idToken: identity.idToken };
  try {
    const tokens = await exchangeAppleCode({
      code: identity.code!,
      idToken: identity.idToken,
      redirectUri: identity.redirectUri,
    });
    return { idToken: identity.idToken, ...tokens };
  } catch (e) {
    console.error('Apple code exchange failed:', e);
    return { status: 502, error: 'Apple didn’t answer. Try again.', code: 'provider_failed' };
  }
}

export async function findLinked(identity: Pick<Identity, 'provider' | 'sub'>) {
  const [row] = await db
    .select()
    .from(account)
    .where(and(eq(account.providerId, identity.provider), eq(account.accountId, identity.sub)));
  return row ?? null;
}

// ── Grants: how a sign-in in Android's browser gets back into the app ───────
// The browser returns to the app with a random code. Only the app that started
// can use it, because only it knows the verifier behind the challenge (PKCE).

type GrantValue = {
  idToken: string;
  nonce: string;
  code: string;
  redirectUri: string;
  challenge: string;
  name?: Identity['name'];
};

const GRANT_MS = 5 * 60_000;
const grantKey = (grant: string) => `apple-grant:${sha256(grant)}`;

export async function createGrant(value: GrantValue): Promise<string> {
  const grant = randomBytes(32).toString('base64url');
  await db.insert(verification).values({
    id: randomBytes(16).toString('hex'),
    identifier: grantKey(grant),
    value: JSON.stringify(value),
    expiresAt: new Date(Date.now() + GRANT_MS),
  });
  return grant;
}

async function openGrant(grant: string | undefined, verifier: string | undefined) {
  if (!grant || !verifier) return null;
  const [row] = await db
    .select()
    .from(verification)
    .where(and(eq(verification.identifier, grantKey(grant)), gt(verification.expiresAt, new Date())));
  if (!row) return null;
  const { challenge, ...proof } = JSON.parse(row.value) as GrantValue;
  if (sha256(verifier) !== challenge) return null;
  return {
    ...proof,
    spend: async () => {
      await db.delete(verification).where(eq(verification.id, row.id));
    },
  };
}
