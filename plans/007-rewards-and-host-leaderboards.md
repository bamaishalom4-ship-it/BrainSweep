# Plan 007: Add publisher rewards (signed events) and host-scoped leaderboards

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If any "STOP conditions" item occurs, stop and report; do not improvise. When done, update this plan's status row in `plans/README.md`. Work on a branch named `advisor/007-rewards-and-host-leaderboards`; commit per step; do NOT push or open a PR unless told to.
>
> **Drift check (run first)**: see the hash list in "Project context" below.

## Status

- **Priority**: P1
- **Effort**: L
- **Risk**: MED
- **Depends on**: 004, 005
- **Category**: direction
- **Planned at**: site build `brainsweep-pwa-v37`, 2026-12-09

## Why this matters

The strongest reason a publisher pays is retention: the widget must trigger something the publisher cares about (a coupon, unlocking an article, app points) and bring players back. Rewards need a signed result so hosts can trust them, and a leaderboard limited to the host's audience makes the competition feel local.

## Project context (read first; this plan is self-contained)

BrainSweep is a 60-second number puzzle game by MadeByKubo (Nigeria), live at https://brainsweep-tau.vercel.app/ on Vercel. It is a **static, framework-free site**: `index.html`, `styles.css`, `config.js`, `analytics.js`, `game.js` (about 5,250 lines, one IIFE, vanilla JS), `sw.js` (offline service worker, cache name `brainsweep-pwa-v37`), `manifest.json`, `developers/` (Publisher Developer Kit and embed generator), `privacy-policy/`, `terms-of-service/`. Fonts are local (`fonts/press-start-2p-latin.woff2`, `fonts/vt323-latin.woff2`).

**Product direction (decided by the owner):** BrainSweep is becoming a paid **engagement and retention widget** for both **blogs/websites and mobile/web apps**. Publishers embed it, readers/users play a 60-second round, and publishers get engagement, rewards and reporting. The owner plans to charge publishers. The retro amber CRT look is the default skin but must not be the only one.

**Already built (do not rebuild):** `?embed=true` mode; URL params `difficulty, theme, pattern, daily, brand_logo, brand_color, sponsor_text, cta_text, cta_url, consent, whitelabel, domain`; sanitizers `sanitizePlainText` and `sanitizeHttpsUrl` (`game.js` ~4190-4210); `applyEmbedUrlParams()` (`game.js` ~4212); `state` object (`game.js` ~374); host messaging `postEmbedEvent(type, payload)` in `game.js:49` which calls `BrainSweepAnalytics.postEmbedMessage` in `analytics.js:275`, emitting `{source:'brainsweep', type, payload}` with targetOrigin `'*'` for types `ready` (game.js ~4313), `start` (~2001), `end` (~2227), `cta_click` (~3138); consent-gated analytics via `BrainSweepAnalytics.track` (Umami); `checkEmbedDomainLicense()` in `analytics.js:113` (allows ALL domains when `allowedEmbedDomains` in `config.js` is empty, which it is); leaderboard calls a Google Apps Script URL held in `config.js` as `leaderboardApiUrl`; daily seeded board (Africa/Lagos date), streak, achievements, share, PWA.

**Code conventions to match:** 2-space indent, single quotes, semicolons, `const`/`let`, small named functions inside the IIFE, failures swallowed with `try { ... } catch { /* ignore */ }`, never send email/username/PII to analytics, no new third-party runtime dependencies in the browser bundle, no inline event handlers, accessible names kept (`aria-label`, `title`), `prefers-reduced-motion` and the in-game Reduced Motion setting respected.

**Hard rules for every plan:** never commit secrets (use Vercel environment variables; only variable NAMES appear in code and docs); never change core gameplay rules, scoring, difficulty values or the seeded daily board generation unless the plan says so; the game must keep working offline and when opened directly (not embedded); keep the existing Home tab copy and layout.

**Drift check (no git SHA was available to the advisor, so use content hashes of the deployed files at planning time, 2026-12-09):** `game.js` md5 `b346cc57552ed60c02521a520ddb0920`, `analytics.js` `4a66f37e81fcfb5bbc84bc44418194ab`, `config.js` `ada4659de0d26d9ac58b25499405fde4`, `styles.css` `43405cb583582026b0c781a697cbb991`, `index.html` `7a74e3fcd26512b5a7df646d1927f4f8`, `sw.js` `f005c7f566fb746f85f6cb72ede37fcf`. Run `md5sum` on each in-scope file. If a hash differs, the owner has changed it since planning: re-read the "Current state" excerpts against the live file and STOP if they no longer match. Plans after 001 may legitimately differ because earlier plans changed the files; in that case verify the excerpt's logic, not its line number.

## Current state
- The `end` event is emitted by `postEmbedEvent('end', {...})` (`game.js` ~2227) with unsigned stats; the host can only trust it as much as the browser.
- The leaderboard is global per difficulty and board (`today|week|all`); embed mode currently skips registration (`game.js` ~3947, `else if (!state.isEmbedMode)`).
- Entitlements (plan 004) expose `features.rewards` and `features.leaderboards`.
- Round start/finish and validation are server-side (plan 005).

## Steps
### Step 1: Reward rules per publisher
Table `reward_rules(id, publisher_id, kind, threshold, difficulty, label, payload jsonb, once_per_player_per_day bool)`. `kind` in `score_at_least`, `complete_daily`, `streak_days`. Example payload: `{ "type": "coupon", "code": "BRAIN10" }`. Admin script `scripts/set-reward.mjs`. Validate `label` (max 40 chars, plain text) and `payload` size (max 500 bytes).
### Step 2: Evaluate on finish
In `/api/round/finish` (plan 005), after an accepted round for a publisher on a plan with `features.rewards`, evaluate rules and, when matched, create a `reward_grants` row (unique on `publisher_id, player_id, rule_id, day` when `once_per_player_per_day`). Return `{ reward: { id, label, token } }` where `token` is an HMAC over `{ grantId, publisherId, ruleId, exp }` (24-hour expiry).
### Step 3: Client end screen and host event
Show a clear reward card on the results screen using the label text only (no payload shown unless the publisher allows `showCodeInGame`, default false). Emit `postEmbedEvent('reward', { id, label, token })`. The host page or its server verifies the token via `GET /api/reward/verify?token=` returning `{ valid, ruleId, label, payload }` for the publisher that owns it; the verify endpoint requires the publisher's secret API key sent as `Authorization: Bearer sk_live_...` (a second, secret key per publisher stored hashed; shown once by the admin script).
### Step 4: Host-scoped leaderboards
Add `pub` to `/api/leaderboard` filtering (plan 005) so a publisher with `features.leaderboards` gets a board that contains only rounds started under their key. Enable the leaderboard and name registration in embed mode only when `features.leaderboards`; keep the consent banner rules (name entry stays optional, no email required in embed mode).
### Step 5: Widget API
`widget.js`: `BrainSweep.on('reward', fn)` receives `{ label, token }`; document a 10-line example "show a coupon when the reward event fires and verify on your server".
### Step 6: Developer Kit
Document reward rules, the verify endpoint and examples for plain JavaScript and Node.
## Test plan
vitest: rule evaluation (threshold boundaries, once-per-day), token signature and expiry, cross-publisher verify rejected. Playwright: mocked finish response with a reward shows the card and emits the host message.
## Done criteria
- [ ] Tests pass
- [ ] A forged `reward` message cannot pass `/api/reward/verify`
- [ ] Free-plan publishers receive no `reward` field
- [ ] Status row updated
## STOP conditions
- The owner has not decided reward kinds beyond the three listed: build only those.
- Any design that would reveal a coupon code to the client before server verification (unless `showCodeInGame` is true).
## Maintenance notes
Rewards touch money-equivalent value: log every grant. Add per-publisher caps (maximum grants per day) before launching to large sites.

