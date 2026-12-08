# Plan 006: Collect per-publisher engagement data and ship a publisher dashboard with monthly reports

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If any "STOP conditions" item occurs, stop and report; do not improvise. When done, update this plan's status row in `plans/README.md`. Work on a branch named `advisor/006-publisher-analytics`; commit per step; do NOT push or open a PR unless told to.
>
> **Drift check (run first)**: see the hash list in "Project context" below.

## Status

- **Priority**: P2
- **Effort**: L
- **Risk**: MED
- **Depends on**: 004, 005
- **Category**: direction
- **Planned at**: site build `brainsweep-pwa-v37`, 2026-12-09

## Why this matters

Publishers pay for outcomes: plays started, rounds completed, return visits, reward claims and CTA clicks. Today all telemetry goes to the owner's Umami project, hosts only see raw postMessage events, and the licence form promises monthly reports with nothing behind it.

## Project context (read first; this plan is self-contained)

BrainSweep is a 60-second number puzzle game by MadeByKubo (Nigeria), live at https://brainsweep-tau.vercel.app/ on Vercel. It is a **static, framework-free site**: `index.html`, `styles.css`, `config.js`, `analytics.js`, `game.js` (about 5,250 lines, one IIFE, vanilla JS), `sw.js` (offline service worker, cache name `brainsweep-pwa-v37`), `manifest.json`, `developers/` (Publisher Developer Kit and embed generator), `privacy-policy/`, `terms-of-service/`. Fonts are local (`fonts/press-start-2p-latin.woff2`, `fonts/vt323-latin.woff2`).

**Product direction (decided by the owner):** BrainSweep is becoming a paid **engagement and retention widget** for both **blogs/websites and mobile/web apps**. Publishers embed it, readers/users play a 60-second round, and publishers get engagement, rewards and reporting. The owner plans to charge publishers. The retro amber CRT look is the default skin but must not be the only one.

**Already built (do not rebuild):** `?embed=true` mode; URL params `difficulty, theme, pattern, daily, brand_logo, brand_color, sponsor_text, cta_text, cta_url, consent, whitelabel, domain`; sanitizers `sanitizePlainText` and `sanitizeHttpsUrl` (`game.js` ~4190-4210); `applyEmbedUrlParams()` (`game.js` ~4212); `state` object (`game.js` ~374); host messaging `postEmbedEvent(type, payload)` in `game.js:49` which calls `BrainSweepAnalytics.postEmbedMessage` in `analytics.js:275`, emitting `{source:'brainsweep', type, payload}` with targetOrigin `'*'` for types `ready` (game.js ~4313), `start` (~2001), `end` (~2227), `cta_click` (~3138); consent-gated analytics via `BrainSweepAnalytics.track` (Umami); `checkEmbedDomainLicense()` in `analytics.js:113` (allows ALL domains when `allowedEmbedDomains` in `config.js` is empty, which it is); leaderboard calls a Google Apps Script URL held in `config.js` as `leaderboardApiUrl`; daily seeded board (Africa/Lagos date), streak, achievements, share, PWA.

**Code conventions to match:** 2-space indent, single quotes, semicolons, `const`/`let`, small named functions inside the IIFE, failures swallowed with `try { ... } catch { /* ignore */ }`, never send email/username/PII to analytics, no new third-party runtime dependencies in the browser bundle, no inline event handlers, accessible names kept (`aria-label`, `title`), `prefers-reduced-motion` and the in-game Reduced Motion setting respected.

**Hard rules for every plan:** never commit secrets (use Vercel environment variables; only variable NAMES appear in code and docs); never change core gameplay rules, scoring, difficulty values or the seeded daily board generation unless the plan says so; the game must keep working offline and when opened directly (not embedded); keep the existing Home tab copy and layout.

**Drift check (no git SHA was available to the advisor, so use content hashes of the deployed files at planning time, 2026-12-09):** `game.js` md5 `b346cc57552ed60c02521a520ddb0920`, `analytics.js` `4a66f37e81fcfb5bbc84bc44418194ab`, `config.js` `ada4659de0d26d9ac58b25499405fde4`, `styles.css` `43405cb583582026b0c781a697cbb991`, `index.html` `7a74e3fcd26512b5a7df646d1927f4f8`, `sw.js` `f005c7f566fb746f85f6cb72ede37fcf`. Run `md5sum` on each in-scope file. If a hash differs, the owner has changed it since planning: re-read the "Current state" excerpts against the live file and STOP if they no longer match. Plans after 001 may legitimately differ because earlier plans changed the files; in that case verify the excerpt's logic, not its line number.

## Current state
- `analytics.js` `track(eventName, props)` dispatches to Umami/Plausible/PostHog/GA4 only when consent is present; in embed mode analytics are off unless `?consent=1` (`analytics.js` `hasAnalyticsConsent`). `sanitizeProps` strips keys containing `email`, `user` or `name`, and adds `embed_domain`.
- Events emitted by the game: `embed_load, first_play, game_start, game_end, daily_sweep_complete, leaderboard_register, share_click, embed_cta_click, return_visit`.
- Privacy promises: no email or username in analytics; NDPA/GDPR/CCPA consent respected. Keep them.

## Decisions already made
Server-side first-party counting of **aggregate, non-personal** events is allowed without consent only if it uses no cookies, no persistent identifiers and no IP storage. Anything using a persistent player id requires consent (`?consent=1` or the consent banner outside embeds).

## Scope
**In scope:** `api/events.js`, `api/dashboard/*.js`, `dashboard/index.html` + `dashboard/dashboard.js` (new static page), `db/schema.sql` additive tables, `scripts/monthly-report.mjs`, client event hook in `analytics.js`, tests.
**Out of scope:** payments, rewards, third-party analytics providers.

## Steps
### Step 1: Schema
`events(id bigserial, publisher_id uuid null, type text, difficulty text, day date, count int)` as a **daily rollup** table with a unique key `(publisher_id, type, difficulty, day)` and `insert ... on conflict do update set count = events.count + 1`. Add `unique_players_daily(publisher_id, day, player_hash)` filled only when consent is true; `player_hash` is a daily-rotating salted hash so players cannot be tracked across days.
### Step 2: Ingest
`POST /api/events { pub, type, difficulty }`. Allow only the event types listed above plus `reward_claimed`, `resize`. Reject others. No IP stored. Rate limit per IP hash (hash with a daily salt, store nothing else).
### Step 3: Client hook
In `analytics.js` `track()`, additionally call `navigator.sendBeacon('/api/events', JSON.stringify({...}))` when `pub` exists and the event type is on the allow-list. Aggregate counting works without consent because it carries no identifier; the player-hash event is sent only when consent is true.
**Verify**: Playwright: in embed mode with a `pub` and no consent, a `game_start` produces exactly one beacon request containing no player id.
### Step 4: Dashboard API
`GET /api/dashboard/summary?from=&to=` with `Authorization: Bearer <publisher dashboard token>`. Tokens: `dashboard_tokens(token_hash, publisher_id)`; generated by the admin script, stored hashed (SHA-256), shown once. Return per day: embed loads, rounds started, rounds completed, completion rate, average score by difficulty, rewards claimed, CTA clicks, returning players (requires consented hashes).
### Step 5: Dashboard page
A static page at `/dashboard/` styled with the game's design tokens: date range picker, 5 stat cards, one line chart per metric (use inline SVG, no chart library), CSV export button. Plain language only; works at 360px wide; keyboard accessible.
### Step 6: Monthly report
`scripts/monthly-report.mjs --month 2026-12` writes a one-page HTML report per publisher into `reports/` (the owner emails these manually at first). Include totals, the best day, completion rate, and plain-language insight lines such as "Players who came back within 3 days: N".
## Test plan
vitest on the rollup SQL helpers and on token hashing; Playwright for beacon behaviour and dashboard rendering with mocked API. Pattern: plan 004.
## Done criteria
- [ ] Tests pass
- [ ] `grep -rn "ip\b\|remoteAddress" api/events.js` shows no persisted IP
- [ ] A dashboard token for publisher A cannot read publisher B (test asserts 403)
- [ ] Status row updated
## STOP conditions
- Legal question: if you cannot decide whether a counter needs consent, default to consent-required and report.
- Any need to store an email or username in analytics tables.
## Maintenance notes
Show publishers the exact data collected on the dashboard footer and in the DPA page. Update `privacy-policy/` text in the same release (owner approves wording).

