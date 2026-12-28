const dev = process.env.NODE_ENV !== 'production';

/** Local `supabase start` DB (ports shifted to 553xx, see supabase/config.toml). */
const LOCAL_DB_URL = 'postgresql://postgres:postgres@127.0.0.1:55322/postgres';

function required(name: string, devFallback: string): string {
  const value = process.env[name];
  if (value) return value;
  if (dev) return devFallback;
  throw new Error(`Missing required env var ${name}`);
}

const port = Number(process.env.PORT ?? 8787);

export const env = {
  dev,
  port,
  databaseUrl: required('DATABASE_URL', LOCAL_DB_URL),
  authSecret: required('BETTER_AUTH_SECRET', 'mypact-dev-secret-never-use-in-production'),
  /** Public origin this API is served from, e.g. https://my-pact.vercel.app */
  baseUrl: process.env.BETTER_AUTH_URL ?? `http://localhost:${port}`,
  corsOrigins: (
    process.env.CORS_ORIGINS ??
    'http://localhost:8081,http://localhost:8090,http://localhost:19006'
  ).split(','),
  /** Without it the cron route is closed; reads still sweep (ADR-0032). */
  cronSecret: process.env.CRON_SECRET || (dev ? 'mypact-dev-cron-secret' : undefined),
  /** Email through Resend. In dev, mail is printed instead (server/lib/mailer.ts). */
  mail: {
    apiKey: process.env.RESEND_API_KEY || undefined,
    from: process.env.EMAIL_FROM || undefined,
  },
  /**
   * Google client IDs whose ID tokens we accept: the iPhone one and the web
   * one, which Android's Credential Manager uses. Comma-separated.
   */
  googleClientIds: list(process.env.GOOGLE_CLIENT_IDS),
  apple: readApple(),
  applePush: readApplePush(),
};

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

/** Sign in with Apple is on only when all four are set; the key is needed to revoke on delete. */
function readApple() {
  const bundleId = process.env.APPLE_APP_BUNDLE_IDENTIFIER;
  const teamId = process.env.APPLE_TEAM_ID;
  const keyId = process.env.APPLE_KEY_ID;
  const privateKey = process.env.APPLE_PRIVATE_KEY;
  if (!bundleId || !teamId || !keyId || !privateKey) return null;
  return {
    bundleId,
    teamId,
    keyId,
    privateKey: readKeyFile(privateKey),
    /** a Services ID, needed only for Apple on Android */
    servicesId: process.env.APPLE_SERVICES_ID || undefined,
  };
}

/** Push to iPhones is on when all four are set. The key may be the same one as for Sign in with Apple. */
function readApplePush() {
  const bundleId = process.env.APPLE_APP_BUNDLE_IDENTIFIER;
  const teamId = process.env.APPLE_TEAM_ID;
  const keyId = process.env.APPLE_PUSH_KEY_ID;
  const privateKey = process.env.APPLE_PUSH_PRIVATE_KEY;
  if (!bundleId || !teamId || !keyId || !privateKey) return null;
  return { bundleId, teamId, keyId, privateKey: readKeyFile(privateKey) };
}

/** A .p8 file, base64-encoded so it fits on one line. */
function readKeyFile(value: string): string {
  return Buffer.from(value, 'base64').toString('utf8');
}
