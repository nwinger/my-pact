# Backend setup

The backend is a Hono app (`server/`) exposed at `/api/*`, with Better Auth
for sessions and Drizzle over Supabase Postgres (see
[ADR 0001](adr/0001-backend-stack.md)).

## Run locally

```bash
supabase start            # local Postgres + Studio (ports 553xx — Docker/OrbStack required)
npm run db:migrate        # apply drizzle/ migrations
npm run api               # Hono API on http://localhost:8787/api

EXPO_PUBLIC_API_URL=http://localhost:8787 npx expo start --web
```

The server needs no `.env` for local dev — `server/env.ts` falls back to the
local Supabase DB URL and a dev-only auth secret. The client, however,
**requires** `EXPO_PUBLIC_API_URL` (copy `.env.example` to `.env`, or pass it
inline as above): booting without it fails fast at startup — there is no
offline/demo fallback (ADR-0004). On a physical device, point
`EXPO_PUBLIC_API_URL` at your machine's LAN IP, not localhost.

Useful: Supabase Studio at http://127.0.0.1:55323, `supabase stop` when done.

## Schema changes

```bash
# after editing server/db/schema.ts:
npm run db:generate       # writes a migration into drizzle/
npm run db:migrate        # applies it

# after changing Better Auth config (plugins, additionalFields):
npm run auth:schema       # regenerates server/db/auth-schema.ts
npm run db:generate && npm run db:migrate
```

## How auth works

- Better Auth serves `/api/auth/*` (email+password enabled,
  `minPasswordLength: 6` to match the client copy).
- The **bearer plugin** returns the session token in the `set-auth-token`
  response header on sign-in/sign-up. The client stores it (secure storage on
  device) and sends `Authorization: Bearer <token>`.
- `docs/api.md` is the contract the apps build on.
- App profile fields live on the Better Auth `user` table; `user.name` is the
  username.

## Keys to set up — checklist (you)

The server starts without any of these. Each one turns something on, and
`GET /api/features` shows what is on. Until then the apps hide it.

### Closing the days

`CRON_SECRET`: `openssl rand -base64 32`. Vercel sends it by itself with the
schedule in `vercel.json`, every 15 minutes. Without it, days are closed only
when one of the two friends opens the app, and push has nothing to tell until
then.

### Mail, for a new password

1. Make an account at https://resend.com, add your domain under **Domains** and
   put the DNS records it shows at your domain's provider.
2. Make an API key with sending access: `RESEND_API_KEY`.
3. `EMAIL_FROM`, for example `Pact <hello@example.com>`, on that domain.

Locally no key is needed: the mail is printed in the terminal.

### Apple

1. https://developer.apple.com/account/resources/identifiers → the app's
   **App ID**, turn on **Sign in with Apple**. Its bundle id is
   `APPLE_APP_BUNDLE_IDENTIFIER`.
2. **Keys** → new key with **Sign in with Apple** for that App ID. Download the
   `.p8` file (Apple gives it once). `APPLE_KEY_ID` is the key's id,
   `APPLE_TEAM_ID` is under Membership, and `APPLE_PRIVATE_KEY` is the file in
   base64: `base64 -i AuthKey_XXXXXXXXXX.p8`.
3. For Android: a **Services ID** connected to the App ID, with your API's domain
   and the return URL `<BETTER_AUTH_URL>/api/social/apple/callback`. Its
   identifier is `APPLE_SERVICES_ID`. Apple requires HTTPS, so this can't be
   tried on localhost.

Apple is on when the four values in step 1 and 2 are set.

### Push to iPhones

1. The same **App ID** as above: turn on **Push Notifications**.
2. **Keys** → new key with **Apple Push Notifications service (APNs)**, for both
   sandbox and production. `APPLE_PUSH_KEY_ID` is its id and
   `APPLE_PUSH_PRIVATE_KEY` the `.p8` file in base64, as above. One key can have
   both services; then the two pairs have the same values.

Push is on when these two, `APPLE_APP_BUNDLE_IDENTIFIER` and `APPLE_TEAM_ID` are
set. It needs `CRON_SECRET` too, to tell about days nobody looks in on. Locally
no key is needed: the push is printed in the terminal.

### Google

https://console.cloud.google.com/apis/credentials → make these OAuth client IDs:

1. **iOS**, with the bundle id.
2. **Web application**, with no redirect address. Android asks for tokens made
   for this one.
3. **Android**, with the package name and the signing key's SHA-1. It isn't sent
   to the server, but Google requires it to exist.

`GOOGLE_CLIENT_IDS` is the first two, with a comma between. No secret is needed.

## Deploy to Vercel

1. Vercel project on this repo. `vercel.json` disables framework detection and
   sends all of `/api/*` to one function, `api/index.mjs`. `npm run build:api`
   first puts the server in one file, `dist/server.mjs`; to see what Vercel
   would deploy, run `npx vercel build`. The function runs in Stockholm
   (`regions` in `vercel.json`), next to the database.

   Put the project on a Pro team. Function use and builds are billed there, and
   the team's monthly credit pays first. The schedule is about 3,000 runs a
   month, well under a dollar. Vercel keeps it off on preview branches; leave it
   so. To be sure of the cost, give the project its own budget under **Spend
   Management** and turn on **Pause production**: at the budget the API stops,
   and only this project.
2. Create a Supabase cloud project in Stockholm (`eu-north-1`). In another
   region, change `regions` in `vercel.json` too. Run migrations against it:
   `DATABASE_URL=<direct-connection-url> npm run db:migrate`.
3. Project env vars:
   - `DATABASE_URL` — the Supabase **transaction pooler** URL (port 6543;
     the driver already runs `prepare: false`)
   - `BETTER_AUTH_SECRET` — `openssl rand -base64 32`
   - `BETTER_AUTH_URL` — `https://<project>.vercel.app`
   - `CORS_ORIGINS` — comma-separated web origins of the client
   - the keys in the checklist above, when ready

   Run the migration **before** the new code is deployed, also on later
   deploys: the server reads the new columns at once.
4. Point the app at it: `EXPO_PUBLIC_API_URL=https://<project>.vercel.app`.

5. Close Supabase's own Data API (Project Settings → Data API), or turn on
   row-level security. Our tables have no policies and nothing of ours uses it,
   but with it on, the project's public `anon` key can read them.

## Not wired yet

Push to Android (#43), confirming the email address at sign-up and changing it
(#22), and unblocking (#14). ADR-0032 and 0033 say what is built and what differs from the older
ADRs.
