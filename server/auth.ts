import { expo } from '@better-auth/expo';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { bearer } from 'better-auth/plugins/bearer';
import { eq } from 'drizzle-orm';

import { db } from './db';
import * as schema from './db/schema';
import { env } from './env';
import { appleAudiences } from './lib/apple';
import { sendResetPassword } from './lib/reset-password';
import { tintFor } from './lib/tint';
import { normalizeUsername, providedName } from './lib/username';

/** The URL scheme of the apps; they identify with it in `expo-origin`. */
export const APP_SCHEME = 'mypact://';

const DAY = 60 * 60 * 24;

export const auth = betterAuth({
  baseURL: env.baseUrl,
  secret: env.authSecret,
  database: drizzleAdapter(db, { provider: 'pg', schema }),
  emailAndPassword: {
    enabled: true,
    // matches the client's "Passwords are at least 6 characters" validation
    minPasswordLength: 6,
    resetPasswordTokenExpiresIn: 60 * 60,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: ({ user, token }) => sendResetPassword(user, token),
    // The link reached them, so the address is theirs. From here on Apple and
    // Google may join the account without asking for the password (ADR-0019).
    onPasswordReset: async ({ user }) => {
      await db.update(schema.user).set({ emailVerified: true }).where(eq(schema.user.id, user.id));
    },
  },
  // Slides: a session ends 90 days after it was last used (ADR-0017).
  session: { expiresIn: 90 * DAY, updateAge: DAY },
  // In the database, because every Vercel instance has its own memory.
  rateLimit: { storage: 'database' },
  // Our own routes replace these: they keep Apple's refresh token, never
  // attach one identity to two people, and end pacts on delete (ADR-0032).
  disabledPaths: ['/sign-in/social', '/link-social', '/unlink-account', '/delete-user'],
  databaseHooks: {
    user: {
      create: {
        // Runs for every way in: email, Apple and Google.
        before: async (user, ctx) => {
          const tintIndex = tintFor(user.email);
          // Apple and Google may give no usable name; then the app asks (needsName).
          if (user.name === '' && ctx?.path !== '/sign-up/email') {
            return { data: { ...user, tintIndex } };
          }
          const result = normalizeUsername(user.name);
          if ('error' in result) throw new APIError('BAD_REQUEST', { message: result.error });
          return { data: { ...user, name: result.name, tintIndex } };
        },
      },
    },
  },
  user: {
    additionalFields: {
      timezone: { type: 'string', required: false, defaultValue: 'UTC', input: true },
      notificationTime: { type: 'string', required: false, defaultValue: '08:00', input: false },
      tintIndex: { type: 'number', required: false, defaultValue: 0, input: false },
      remindersEnabled: { type: 'boolean', required: false, defaultValue: true, input: false },
      missNotice: { type: 'string', required: false, defaultValue: 'now', input: false },
      deletedAt: { type: 'date', required: false, input: false },
    },
  },
  // Native ID tokens only, so no client secrets here. Each provider is on
  // when its keys are set (docs/backend-setup.md). Account linking keeps Better
  // Auth's defaults: never into an account whose email nobody has confirmed.
  socialProviders: {
    ...(env.googleClientIds.length > 0
      ? {
          google: {
            clientId: env.googleClientIds,
            clientSecret: '',
            mapProfileToUser: (p) => ({
              name: providedName(p.given_name, p.name),
              image: undefined,
            }),
          },
        }
      : {}),
    ...(env.apple
      ? {
          apple: {
            clientId: env.apple.bundleId,
            clientSecret: '',
            audience: appleAudiences(),
            mapProfileToUser: (p) => ({ name: providedName(p.name) }),
          },
        }
      : {}),
  },
  trustedOrigins: [
    ...env.corsOrigins,
    APP_SCHEME,
    // Expo Go / dev clients announce exp:// origins
    ...(env.dev ? ['exp://', 'exp://**'] : []),
  ],
  // expo(): native fetch sends `Origin: null`, which the origin check
  // rejects — the plugin trusts the app scheme sent in the `expo-origin`
  // header instead (src/lib/api.ts sets it on native).
  // bearer(): sign-in responses carry a `set-auth-token` header; clients send
  // it back as `Authorization: Bearer …` — no cookies, which suits Expo
  // native + cross-origin web.
  plugins: [expo(), bearer()],
});

export type SessionUser = typeof auth.$Infer.Session.user;
export type Session = typeof auth.$Infer.Session.session;
