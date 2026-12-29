# My Pact

**Habits stick when witnessed.**

My Pact is a social habit-tracking app built with Expo (iOS + Android + web).
Users commit to habits through accountability contracts — *pacts* — witnessed
by a friend (the *keeper*). The app drives the loop with daily check-ins
("seals"), streaks, and breach notifications.

The app is server-authoritative and online-only for writes (ADR-0004): auth,
the friends graph and pacts run against the backend. The backend also has
check-ins and notifications (`docs/api.md`), which this app doesn't read yet.

## Features

- **Auth flow** — welcome → register/login (email+password, Google/Apple
  buttons), session persisted with expo-secure-store on device. Sign-out and
  the auth guard (`Stack.Protected`) route accordingly. Email+password runs
  against the backend (Better Auth, bearer sessions; Google/Apple are
  scaffolded behind OAuth credentials). `EXPO_PUBLIC_API_URL` is required —
  the app fails fast at startup without it.
- **Pacts** — frequency (daily / chosen weekdays) and goal (target + unit)
  pacts, stored server-side: keeper selection from accepted friends,
  21/30/60/90-day durations (the server authors the dates — an n-day pact
  spans exactly n due days, anchored to the creator's timezone), creator-only
  irreversible cancellation. Pacts naming you appear under **Keeping** with a
  terms-only card and detail (title, cadence, dates, status, creator) — no
  progress is fabricated until check-ins sync. "Make it mutual" sends a
  consent-gated **Proposal** (ADR-0006): one pending pact the Partner
  discovers under incoming Proposals on the Pacts tab and accepts (their
  twin materializes and the dates re-anchor to *their* today, span
  preserved) or declines (vanishes for both sides — re-proposing is
  allowed); the proposer can withdraw without a trace, and nothing accrues
  while pending. Voiding an active mutual twin voids the other unless it
  already completed.
- **Check-ins** — wax-seal stamping with particle burst + haptics, goal
  progress logging via bottom sheet, one check-in per pact per day, a
  00:00–00:30 grace window to seal yesterday, no backfill beyond 7 days.
- **Accountability engine** — a local stand-in for the backend schedulers
  runs on every launch, over pacts the signed-in user *created* (a kept
  pact's check-ins live on the creator's device — nothing is fabricated from
  their absence): missed required days are recorded as failed check-ins,
  breach notifications escalate at 3+ consecutive misses, goal pacts
  complete on reaching target and expired frequency pacts settle as
  completed/incomplete. The server now does the same for real (ADR-0032);
  this engine only draws the phone's own picture.
- **Streaks & stats** — streak math respects each pact's required weekdays;
  profile shows streak, success rate, seals pressed, pacts made, keeper
  count, witnesses.
- **Friends** — invite by email, accept/decline incoming, outgoing-pending
  list, remove, and a one-tap "Pact" shortcut that opens creation with that
  friend preselected as keeper.
- **Notifications** — all five spec types in the inbox with unread badges and
  deep links; a daily local reminder fires at the user's notification time
  (expo-notifications). The server pushes to the native iPhone app only (ADR-0033).
- **Settings** — username, notification time, reminder toggle, sign out.
  The timezone follows the device automatically and is kept in sync with
  the server.
- **Persistence** — domain data in AsyncStorage (account-scoped, cleared on
  sign-out), auth in secure storage; check-ins and streaks survive restarts.

## Design

An "ink on paper" contract aesthetic:

- **Typography** — Fraunces (editorial serif, 600–900 incl. italics) for
  display, Quicksand (rounded sans) for body and UI.
- **Surfaces** — warm cream paper with soft tinted glows and a printed dot
  grain; cards are ink-bordered "tickets" with pastel header bands (butter,
  periwinkle, blush, mint, clay).
- **The seal** — checking in presses a scalloped wax seal onto the day, with
  a spring stamp animation, particle burst, and haptics. Streak flames,
  keeper "signatures" in italic serif, and confetti when every seal of the
  day is pressed carry the metaphor through every screen.
- **Motion** — react-native-reanimated v4 throughout: staggered entrances,
  springy pressables, animated progress rings.
- **App icon** — the wax seal on paper, generated from code
  (`node scripts/generate-icons.mjs`).

## Running it

The backend is required — the app fails fast at startup without
`EXPO_PUBLIC_API_URL` (see `docs/backend-setup.md`):

```bash
npm install
cp .env.example .env    # sets EXPO_PUBLIC_API_URL=http://localhost:8787

supabase start          # local Postgres — needs Docker/OrbStack
npm run db:migrate
npm run api             # Hono API on http://localhost:8787/api

npx expo start          # iOS / Android via Expo Go or dev build
npx expo start --web    # web preview
```

## Structure

```
src/
  app/            expo-router routes (auth-guarded stack: main, create modal,
                  pact/[id], inbox, settings + welcome/login/register)
  screens/        the four tab scenes (home, pacts, friends, profile)
  components/     pact cards, tab bar, seal button, sheet, auth bits, ui/
  store/          zustand stores (domain + auth + tab) with persistence
  lib/            date helpers, streak math, scheduler engine, reminders,
                  hydration, api client (api.ts)
  theme/          design tokens (colors, fonts, radii, shadows)
server/           Hono backend: Better Auth, drizzle schema, all routes in
                  docs/api.md
api/              Vercel Functions entry (catch-all → the Hono app)
drizzle/          generated SQL migrations
supabase/         local Supabase config (`supabase start`, ports 553xx)
docs/             ADRs + backend setup guide (OAuth checklist, deploy)
scripts/          app-icon generator
```

Tab navigation is owned by a small zustand store (`use-tabs.ts`) rather than a
router tab navigator — all four scenes stay mounted with their scroll state,
and inactive ones are `display: none`. This sidesteps an expo-router web issue
where inactive tab scenes stay visible, and behaves identically on native.

## Backend status

The backend (Hono + Drizzle/Supabase + Better Auth on Vercel, see
`docs/adr/0001-backend-stack.md`) holds everything the native apps need:
accounts with email, Apple and Google, password reset, deletion, friends,
pacts, check-ins, missed days, settlement, nudges and the inbox. The contract
is `docs/api.md`, and the choices behind it are in ADR-0032.

The Expo app in this repository is older than that. It sends its check-ins to
the server, but still shows check-ins, streaks and the inbox from the phone.
