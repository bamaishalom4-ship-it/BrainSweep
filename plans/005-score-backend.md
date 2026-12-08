# Plan 005: Replace the Apps Script leaderboard with a validated server API

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If any "STOP conditions" item occurs, stop and report; do not improvise. When done, update this plan's status row in `plans/README.md`. Work on a branch named `advisor/005-score-backend`; commit per step; do NOT push or open a PR unless told to.
>
> **Drift check (run first)**: see the hash list in "Project context" below.

## Status

- **Priority**: P1
- **Effort**: L
- **Risk**: HIGH
- **Depends on**: 001, 003
- **Category**: security
- **Planned at**: site build `brainsweep-pwa-v37`, 2026-12-09

## Why this matters

The client sends its own score and time to a public Google Apps Script URL, so anyone can post any score, and Apps Script has quotas and slow cold starts that will not scale to publisher traffic. Leaderboards and rewards are only worth paying for if the scores are trustworthy.

## Project context (read first; this plan is self-contained)

BrainSweep is a 60-second number puzzle game by MadeByKubo (Nigeria), live at https://brainsweep-tau.vercel.app/ on Vercel. It is a **static, framework-free site**: `index.html`, `styles.css`, `config.js`, `analytics.js`, `game.js` (about 5,250 lines, one IIFE, vanilla JS), `sw.js` (offline service worker, cache name `brainsweep-pwa-v37`), `manifest.json`, `developers/` (Publisher Developer Kit and embed generator), `privacy-policy/`, `terms-of-service/`. Fonts are local (`fonts/press-start-2p-latin.woff2`, `fonts/vt323-latin.woff2`).

**Product direction (decided by the owner):** BrainSweep is becoming a paid **engagement and retention widget** for both **blogs/websites and mobile/web apps**. Publishers embed it, readers/users play a 60-second round, and publishers get engagement, rewards and reporting. The owner plans to charge publishers. The retro amber CRT look is the default skin but must not be the only one.

**Already built (do not rebuild):** `?embed=true` mode; URL params `difficulty, theme, pattern, daily, brand_logo, brand_color, sponsor_text, cta_text, cta_url, consent, whitelabel, domain`; sanitizers `sanitizePlainText` and `sanitizeHttpsUrl` (`game.js` ~4190-4210); `applyEmbedUrlParams()` (`game.js` ~4212); `state` object (`game.js` ~374); host messaging `postEmbedEvent(type, payload)` in `game.js:49` which calls `BrainSweepAnalytics.postEmbedMessage` in `analytics.js:275`, emitting `{source:'brainsweep', type, payload}` with targetOrigin `'*'` for types `ready` (game.js ~4313), `start` (~2001), `end` (~2227), `cta_click` (~3138); consent-gated analytics via `BrainSweepAnalytics.track` (Umami); `checkEmbedDomainLicense()` in `analytics.js:113` (allows ALL domains when `allowedEmbedDomains` in `config.js` is empty, which it is); leaderboard calls a Google Apps Script URL held in `config.js` as `leaderboardApiUrl`; daily seeded board (Africa/Lagos date), streak, achievements, share, PWA.

**Code conventions to match:** 2-space indent, single quotes, semicolons, `const`/`let`, small named functions inside the IIFE, failures swallowed with `try { ... } catch { /* ignore */ }`, never send email/username/PII to analytics, no new third-party runtime dependencies in the browser bundle, no inline event handlers, accessible names kept (`aria-label`, `title`), `prefers-reduced-motion` and the in-game Reduced Motion setting respected.

**Hard rules for every plan:** never commit secrets (use Vercel environment variables; only variable NAMES appear in code and docs); never change core gameplay rules, scoring, difficulty values or the seeded daily board generation unless the plan says so; the game must keep working offline and when opened directly (not embedded); keep the existing Home tab copy and layout.

**Drift check (no git SHA was available to the advisor, so use content hashes of the deployed files at planning time, 2026-12-09):** `game.js` md5 `b346cc57552ed60c02521a520ddb0920`, `analytics.js` `4a66f37e81fcfb5bbc84bc44418194ab`, `config.js` `ada4659de0d26d9ac58b25499405fde4`, `styles.css` `43405cb583582026b0c781a697cbb991`, `index.html` `7a74e3fcd26512b5a7df646d1927f4f8`, `sw.js` `f005c7f566fb746f85f6cb72ede37fcf`. Run `md5sum` on each in-scope file. If a hash differs, the owner has changed it since planning: re-read the "Current state" excerpts against the live file and STOP if they no longer match. Plans after 001 may legitimately differ because earlier plans changed the files; in that case verify the excerpt's logic, not its line number.

## Current state

- `config.js` holds `leaderboardApiUrl` (a `https://script.google.com/macros/s/.../exec` URL; its value is a public endpoint, do not copy it into new files).
- `game.js` ~3915-3960 submits with `postScoreToBackend({ username, email, difficulty, sessionScore, timeTakenMs, isDaily, roundId, marketingOptIn, action: 'submit_score' })`. `fetchWithTimeout` (`game.js` ~3625) uses an 8-second timeout. `createRoundId()` and `getOrCreatePlayerId()` (`brainsweep_player_id_v1`) exist client-side. A local mirror (`upsertLocalLeaderboardMirror`) is the offline fallback.
- Rendering uses `textContent` (safe); keep it that way.
- The CSP `connect-src` currently lists `https://script.google.com`.
- The server cannot re-run a round, but it can enforce timing: a round has a server-issued start time, a fixed number of targets per difficulty, a minimum plausible time per target, and one submission per round id.

## Commands you will need
`npm test`, `npx vitest run`, `npx vercel dev`. Env var NAMES: `DATABASE_URL`, `ROUND_SIGNING_SECRET`, `ADMIN_API_TOKEN`.

## Scope
**In scope:** `api/round/start.js`, `api/round/finish.js`, `api/leaderboard.js`, `db/schema.sql` (additive), the client leaderboard module (`src/leaderboard.js` after plan 003, otherwise the same code in `game.js`), `config.js` (new `apiBase`), `vercel.json`, tests.
**Out of scope:** reward logic (plan 007), changing scoring rules, deleting the Apps Script endpoint (keep as read-only fallback until migration is verified).

## Steps

### Step 1: Schema (additive)
```sql
create table rounds (
  round_id text primary key, player_id text not null, publisher_id uuid null,
  difficulty text not null check (difficulty in ('easy','medium','hard')),
  is_daily boolean not null default false, daily_key text null,
  started_at timestamptz not null default now(), finished_at timestamptz null,
  score int null, time_ms int null, status text not null default 'started'
);
create table players (
  player_id text primary key, username text not null, email_hash text null,
  marketing_opt_in boolean not null default false, created_at timestamptz not null default now()
);
create index on rounds (difficulty, is_daily, daily_key, score desc);
```
Store only a salted hash of the email unless `marketing_opt_in` is true; when true, store the email in a separate table `marketing_contacts` with `player_id`.
**Verify**: apply to the dev database.

### Step 2: Start endpoint
`POST /api/round/start { playerId, difficulty, isDaily, pub? }` creates a `rounds` row with server time, returns `{ roundId, token }` where `token = HMAC(ROUND_SIGNING_SECRET, roundId + startedAtMs)`. Rate limit: max 30 starts per player id and per IP hash per hour (use a `rate_limits` table or Vercel KV; keep it simple). Reject unknown difficulty.

### Step 3: Finish endpoint with validation
`POST /api/round/finish { roundId, token, score, timeTakenMs, username }`:
- verify token and that the round is `started` and unfinished (idempotent: second call returns the stored result);
- `elapsed = now - started_at` must be at least `timeTakenMs - 1500` and at most `65000 + 5000` (60 second round plus grace);
- `score` must be an integer between 0 and the difficulty target count (`easy 12, medium 20, hard 25`);
- minimum plausible time: `timeTakenMs >= score * 250` (a human cannot extract faster than 4 per second; tune by looking at real data later and record the constant in one place);
- username: trim, 2-20 chars, letters, numbers, space, underscore, hyphen; reject others; apply a small blocklist file `api/_blocklist.json`;
- on any failed check store the round with `status = 'rejected'` and return `{ status: 'ok', accepted: false }` (do not tell the client which rule failed).
**Verify**: vitest tests for each rule: valid score accepted; score 13 on easy rejected; time too short rejected; replay of same round id returns same result; bad token rejected.

### Step 4: Leaderboard read endpoint
`GET /api/leaderboard?difficulty=&board=today|week|all&pub=&limit=50` returns `[{ position, username, score, timeMs }]`, accepted rounds only, best per player per board. Responses cached with `s-maxage=15, stale-while-revalidate=60`. Same JSON shape the client already renders (`position, username, score, timeMs`) so the table code does not change.

### Step 5: Client switch with fallback
Add `apiBase` to `config.js`. The client calls `/api/round/start` when a round starts (non-blocking: if it fails, play on and mark the round `unverified`; unverified rounds are never submitted) and `/api/round/finish` at the end. Keep the existing local mirror for offline. Remove `https://script.google.com` from `connect-src` only after Step 6 is verified.
**Verify**: Playwright with routes mocked: complete a round, assert one start and one finish request; offline: no errors in console.

### Step 6: Data migration and cutover
Write `scripts/import-apps-script.mjs` that reads a CSV export of the old sheet (provided by the owner) into `players`/`rounds` with `status = 'imported'`. Keep the old endpoint as read-only fallback for one release. Report counts imported.

## Test plan
vitest for validation rules; Playwright for client flow. Pattern: plan 004 tests.

## Done criteria
- [ ] All tests pass
- [ ] Posting `score: 999` to `/api/round/finish` with a valid token is stored as rejected
- [ ] No email appears in any API response or analytics event (`grep -rn "email" api/leaderboard.js` shows none returned)
- [ ] Status row updated

## STOP conditions
- The owner's sheet export is not available: finish Steps 1-5 and report.
- Real play data shows the minimum time per target rejects honest players: stop tuning and report numbers.

## Maintenance notes
Server validation cannot prove a human played; it only removes trivial cheating. A later hardening step is a move log (target order plus timestamps) re-checked against the seeded daily board. Keep the validation constants in one file.

