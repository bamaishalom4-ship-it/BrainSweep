# Plan 009: Add share cards, install prompt and opt-in return reminders

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If any "STOP conditions" item occurs, stop and report; do not improvise. When done, update this plan's status row in `plans/README.md`. Work on a branch named `advisor/009-retention-loops`; commit per step; do NOT push or open a PR unless told to.
>
> **Drift check (run first)**: see the hash list in "Project context" below.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW
- **Depends on**: 003, 005
- **Category**: direction
- **Planned at**: site build `brainsweep-pwa-v37`, 2026-12-09

## Why this matters

Streaks, daily boards and achievements exist, but nothing brings a player back after they leave, and sharing is plain text. Share cards, an install prompt at the right moment and opt-in reminders raise return visits, which is the number publishers are buying.

## Project context (read first; this plan is self-contained)

BrainSweep is a 60-second number puzzle game by MadeByKubo (Nigeria), live at https://brainsweep-tau.vercel.app/ on Vercel. It is a **static, framework-free site**: `index.html`, `styles.css`, `config.js`, `analytics.js`, `game.js` (about 5,250 lines, one IIFE, vanilla JS), `sw.js` (offline service worker, cache name `brainsweep-pwa-v37`), `manifest.json`, `developers/` (Publisher Developer Kit and embed generator), `privacy-policy/`, `terms-of-service/`. Fonts are local (`fonts/press-start-2p-latin.woff2`, `fonts/vt323-latin.woff2`).

**Product direction (decided by the owner):** BrainSweep is becoming a paid **engagement and retention widget** for both **blogs/websites and mobile/web apps**. Publishers embed it, readers/users play a 60-second round, and publishers get engagement, rewards and reporting. The owner plans to charge publishers. The retro amber CRT look is the default skin but must not be the only one.

**Already built (do not rebuild):** `?embed=true` mode; URL params `difficulty, theme, pattern, daily, brand_logo, brand_color, sponsor_text, cta_text, cta_url, consent, whitelabel, domain`; sanitizers `sanitizePlainText` and `sanitizeHttpsUrl` (`game.js` ~4190-4210); `applyEmbedUrlParams()` (`game.js` ~4212); `state` object (`game.js` ~374); host messaging `postEmbedEvent(type, payload)` in `game.js:49` which calls `BrainSweepAnalytics.postEmbedMessage` in `analytics.js:275`, emitting `{source:'brainsweep', type, payload}` with targetOrigin `'*'` for types `ready` (game.js ~4313), `start` (~2001), `end` (~2227), `cta_click` (~3138); consent-gated analytics via `BrainSweepAnalytics.track` (Umami); `checkEmbedDomainLicense()` in `analytics.js:113` (allows ALL domains when `allowedEmbedDomains` in `config.js` is empty, which it is); leaderboard calls a Google Apps Script URL held in `config.js` as `leaderboardApiUrl`; daily seeded board (Africa/Lagos date), streak, achievements, share, PWA.

**Code conventions to match:** 2-space indent, single quotes, semicolons, `const`/`let`, small named functions inside the IIFE, failures swallowed with `try { ... } catch { /* ignore */ }`, never send email/username/PII to analytics, no new third-party runtime dependencies in the browser bundle, no inline event handlers, accessible names kept (`aria-label`, `title`), `prefers-reduced-motion` and the in-game Reduced Motion setting respected.

**Hard rules for every plan:** never commit secrets (use Vercel environment variables; only variable NAMES appear in code and docs); never change core gameplay rules, scoring, difficulty values or the seeded daily board generation unless the plan says so; the game must keep working offline and when opened directly (not embedded); keep the existing Home tab copy and layout.

**Drift check (no git SHA was available to the advisor, so use content hashes of the deployed files at planning time, 2026-12-09):** `game.js` md5 `b346cc57552ed60c02521a520ddb0920`, `analytics.js` `4a66f37e81fcfb5bbc84bc44418194ab`, `config.js` `ada4659de0d26d9ac58b25499405fde4`, `styles.css` `43405cb583582026b0c781a697cbb991`, `index.html` `7a74e3fcd26512b5a7df646d1927f4f8`, `sw.js` `f005c7f566fb746f85f6cb72ede37fcf`. Run `md5sum` on each in-scope file. If a hash differs, the owner has changed it since planning: re-read the "Current state" excerpts against the live file and STOP if they no longer match. Plans after 001 may legitimately differ because earlier plans changed the files; in that case verify the excerpt's logic, not its line number.

## Current state
- Share: `navigator.share` with a text fallback to the clipboard (`game.js` ~3091-3120), button `#btnShareResult` (label becomes `COPIED TO CLIPBOARD!`).
- Daily mode: `getLagosDateString()`; streak badge `#homeStreakBadge`; daily completion event `daily_sweep_complete`.
- PWA: `manifest.json` (standalone, portrait) and `sw.js`; no install prompt handling, no push.
- Marketing opt-in at registration exists (`marketingOptIn`). Consent banner rules must be kept; never prompt in embed mode except through the host.

## Scope
**In scope:** share-card canvas module, `beforeinstallprompt` handling, a "Daily reminder" setting, `api/push/*` (optional), result-screen copy, tests.
**Out of scope:** email sending (separate decision), Home tab layout changes.

## Steps
### Step 1: Result share card
Render a 1080x1080 PNG on an offscreen canvas using the game's colours and pixel font (loaded locally): game name, score as `N/total`, difficulty, daily number if daily, streak count, and the site URL. Use `canvas.toBlob`, then `navigator.share({ files: [file], text, url })` when `navigator.canShare({ files })` is true; otherwise download the image. Keep the text-only path as the final fallback. Text on the card must be fixed strings plus numbers, never user-entered names.
**Verify**: Playwright: after a round, clicking share with `navigator.share` stubbed passes a `File` of type `image/png` larger than 5 KB.
### Step 2: Smart install prompt
Capture `beforeinstallprompt`, store the event, and show an "Install" button on the results screen only after the second completed round, never in embed mode and never more than once per 14 days (store the timestamp). Track `install_prompt_shown` and `install_accepted` through `trackEvent`.
### Step 3: Daily reminder setting (opt-in)
Add a Settings toggle "Daily reminder". Two implementations, in order: (a) local only: when the page opens and the player has an active streak and has not played today, show a gentle in-game banner; (b) optional Web Push: subscribe via the service worker with VAPID keys (`VAPID_PRIVATE_KEY` env var name; public key in `config.js`), store subscriptions in a table, and send one reminder per day at the player's chosen hour via a scheduled Vercel cron route that only sends to players who have not played that day. Ask permission only after the player turns the toggle on. Include an unsubscribe action. Never send more than one push per day.
### Step 4: Streak freeze (optional, off by default)
Add a config flag. When on, one missed day per 7 is forgiven. Document the rule in Help text. Do not enable by default; the owner decides.
## Test plan
Playwright for card generation, prompt timing (clock mocked), toggle persistence. vitest for the 14-day rule and streak-freeze logic.
## Done criteria
- [ ] Tests pass
- [ ] No permission prompt appears before the player enables the toggle
- [ ] Nothing in this plan runs in embed mode unless the host enables it (flag `?reminders=1` plus entitlement)
- [ ] Status row updated
## STOP conditions
- `navigator.canShare` behaves differently on target devices in testing: keep the fallback and report.
- Push requires paid infrastructure the owner has not approved: ship (a) only.
## Maintenance notes
Reminder copy must stay neutral and respectful. Add a clear off switch in Settings and in every notification.

