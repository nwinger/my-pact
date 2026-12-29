import http2 from 'node:http2';

import { SignJWT, importPKCS8 } from 'jose';

import { env } from '../env';

/**
 * Apple's push service, spoken to directly (ADR-0033). It only talks HTTP/2,
 * which `fetch` doesn't, so this is the one place that uses node:http2.
 */
export type Environment = 'production' | 'sandbox';
export type ApplePush = {
  token: string;
  environment: Environment;
  /** the row's id: sent twice, it is still one notification on the phone */
  id: string;
  expiresAt: Date;
  payload: Record<string, unknown>;
};
/** `gone`: the app was deleted, or the token was never one of ours. Never send there again. */
export type Verdict = 'sent' | 'gone' | 'failed';

/** The tests put their own server here. */
export const hosts: Record<Environment, string> = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
};

/** Someone's tap waits for this, so Apple gets this long for the whole batch. */
const TIMEOUT_MS = 5000;

/** Send them all. Never throws; the answers are in the same order. */
export async function sendToApple(pushes: ApplePush[]): Promise<Verdict[]> {
  if (pushes.length === 0) return [];
  let jwt: string;
  try {
    jwt = await providerToken();
  } catch (e) {
    console.error('Could not sign for Apple push. Is APPLE_PUSH_PRIVATE_KEY the .p8 file in base64?', e);
    return pushes.map(() => 'failed');
  }
  const verdicts = new Map<ApplePush, Verdict>();
  await Promise.all(
    (['production', 'sandbox'] as const).map(async (environment) => {
      const batch = pushes.filter((p) => p.environment === environment);
      if (batch.length === 0) return;
      // One connection per batch. A kept one would die while Vercel has the function frozen.
      const client = http2.connect(hosts[environment]);
      client.on('error', (e) => console.error('No connection to Apple push:', e.message));
      const timer = setTimeout(() => client.destroy(), TIMEOUT_MS);
      await Promise.all(batch.map(async (push) => verdicts.set(push, await post(client, jwt, push))));
      clearTimeout(timer);
      client.close();
    })
  );
  return pushes.map((p) => verdicts.get(p) ?? 'failed');
}

function post(client: http2.ClientHttp2Session, jwt: string, push: ApplePush): Promise<Verdict> {
  return new Promise((resolve) => {
    let status = 0;
    let body = '';
    const request = client.request({
      ':method': 'POST',
      ':path': `/3/device/${push.token}`,
      authorization: `bearer ${jwt}`,
      'apns-topic': env.applePush!.bundleId,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(Math.floor(push.expiresAt.getTime() / 1000)),
      'apns-collapse-id': push.id,
    });
    request.setEncoding('utf8');
    request.on('response', (headers) => (status = Number(headers[':status'])));
    request.on('data', (chunk) => (body += chunk));
    request.on('error', () => {}); // `close` always follows, with no status
    request.on('close', () => resolve(judge(status, body)));
    request.end(JSON.stringify(push.payload));
  });
}

function judge(status: number, body: string): Verdict {
  if (status === 200) return 'sent';
  let reason = '';
  try {
    reason = JSON.parse(body).reason;
  } catch {
    // no answer, or not from Apple
  }
  if (status === 410 || reason === 'BadDeviceToken') return 'gone';
  // Never the token: it is the address of someone's phone.
  console.error(`Apple push failed: ${status || 'no answer'} ${reason}`);
  return 'failed';
}

let signed: { jwt: string; at: number } | null = null;

/** Apple refuses a token older than an hour, and one that is replaced more often than every 20 minutes. */
async function providerToken(): Promise<string> {
  if (signed && Date.now() - signed.at < 40 * 60_000) return signed.jwt;
  const { teamId, keyId, privateKey } = env.applePush!;
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: keyId })
    .setIssuer(teamId)
    .setIssuedAt()
    .sign(await importPKCS8(privateKey, 'ES256'));
  signed = { jwt, at: Date.now() };
  return jwt;
}
