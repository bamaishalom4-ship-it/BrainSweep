# Plan 003: Split game.js into ES modules, add a build and tighten the security policy

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If any "STOP conditions" item occurs, stop and report; do not improvise. When done, update this plan's status row in `plans/README.md`. Work on a branch named `advisor/003-modularize-and-harden`; commit per step; do NOT push or open a PR unless told to.
>
> **Drift check (run first)**: see the hash list in "Project context" below.

## Status

- **Priority**: P2
- **Effort**: L
- **Risk**: HIGH
- **Depends on**: 001, 002
- **Category**: tech-debt
- **Planned at**: site build `brainsweep-pwa-v37`, 2026-12-09

## Why this matters

`game.js` is one 5,250-line unminified file (about 175 KB) with 36 localStorage touchpoints and a Content-Security-Policy that allows inline scripts. Every later feature (licensing, rewards, backend scores) lands in this file. Splitting it and adding a build makes changes safer for an AI coding agent, loads faster inside host pages, and lets the policy drop unsafe-inline.

## Project context (read first; this plan is self-contained)

BrainSweep is a 60-second number puzzle game by MadeByKubo (Nigeria), live at https://brainsweep-tau.vercel.app/ on Vercel. It is a **static, framework-free site**: `index.html`, `styles.css`, `config.js`, `analytics.js`, `game.js` (about 5,250 lines, one IIFE, vanilla JS), `sw.js` (offline service worker, cache name `brainsweep-pwa-v37`), `manifest.json`, `developers/` (Publisher Developer Kit and embed generator), `privacy-policy/`, `terms-of-service/`. Fonts are local (`fonts/press-start-2p-latin.woff2`, `fonts/vt323-latin.woff2`).

**Product direction (decided by the owner):** BrainSweep is becoming a paid **engagement and retention widget** for both **blogs/websites and mobile/web apps**. Publishers embed it, readers/users play a 60-second round, and publishers get engagement, rewards and reporting. The owner plans to charge publishers. The retro amber CRT look is the default skin but must not be the only one.

**Already built (do not rebuild):** `?embed=true` mode; URL params `difficulty, theme, pattern, daily, brand_logo, brand_color, sponsor_text, cta_text, cta_url, consent, whitelabel, domain`; sanitizers `sanitizePlainText` and `sanitizeHttpsUrl` (`game.js` ~4190-4210); `applyEmbedUrlParams()` (`game.js` ~4212); `state` object (`game.js` ~374); host messaging `postEmbedEvent(type, payload)` in `game.js:49` which calls `BrainSweepAnalytics.postEmbedMessage` in `analytics.js:275`, emitting `{source:'brainsweep', type, payload}` with targetOrigin `'*'` for types `ready` (game.js ~4313), `start` (~2001), `end` (~2227), `cta_click` (~3138); consent-gated analytics via `BrainSweepAnalytics.track` (Umami); `checkEmbedDomainLicense()` in `analytics.js:113` (allows ALL domains when `allowedEmbedDomains` in `config.js` is empty, which it is); leaderboard calls a Google Apps Script URL held in `config.js` as `leaderboardApiUrl`; daily seeded board (Africa/Lagos date), streak, achievements, share, PWA.

**Code conventions to match:** 2-space indent, single quotes, semicolons, `const`/`let`, small named functions inside the IIFE, failures swallowed with `try { ... } catch { /* ignore */ }`, never send email/username/PII to analytics, no new third-party runtime dependencies in the browser bundle, no inline event handlers, accessible names kept (`aria-label`, `title`), `prefers-reduced-motion` and the in-game Reduced Motion setting respected.

**Hard rules for every plan:** never commit secrets (use Vercel environment variables; only variable NAMES appear in code and docs); never change core gameplay rules, scoring, difficulty values or the seeded daily board generation unless the plan says so; the game must keep working offline and when opened directly (not embedded); keep the existing Home tab copy and layout.

**Drift check (no git SHA was available to the advisor, so use content hashes of the deployed files at planning time, 2026-12-09):** `game.js` md5 `b346cc57552ed60c02521a520ddb0920`, `analytics.js` `4a66f37e81fcfb5bbc84bc44418194ab`, `config.js` `ada4659de0d26d9ac58b25499405fde4`, `styles.css` `43405cb583582026b0c781a697cbb991`, `index.html` `7a74e3fcd26512b5a7df646d1927f4f8`, `sw.js` `f005c7f566fb746f85f6cb72ede37fcf`. Run `md5sum` on each in-scope file. If a hash differs, the owner has changed it since planning: re-read the "Current state" excerpts against the live file and STOP if they no longer match. Plans after 001 may legitimately differ because earlier plans changed the files; in that case verify the excerpt's logic, not its line number.

## Current state

- `game.js` structure (search for these markers): `SoundEngine` class (~line 190), `state` object (~374), game loop and drawing, extraction and scoring, `applyEmbedUrlParams` (~4212), consent banner, leaderboard modals (~3320-3900), achievements (~4728), boot at ~5220.
- `index.html` has an inline `<script>` before first paint that applies the saved theme and embed mode, and inline styles on the `<html>` tag. The response header on Vercel is `content-security-policy: default-src 'self'; script-src 'self' 'unsafe-inline' https://cloud.umami.is https://plausible.io; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https://script.google.com ...; frame-src 'self'; frame-ancestors *;` (set in `vercel.json` or the Vercel dashboard: find it first).
- `sw.js` precaches the exact file names `./styles.css`, `./config.js`, `./analytics.js`, `./game.js`.

## Commands you will need
`npm run check`, `npm run lint`, `npm test`, plus new `npm run build` -> writes `dist/`.

## Scope
**In scope:** new `src/` directory with modules; `scripts/build.mjs` (esbuild); `package.json`; `index.html` (script tags and the inline boot script moved to a file); `sw.js` (precache list generated from the build); `vercel.json` (build command, output directory, headers); `tests/`.
**Out of scope:** any gameplay or visual change. Output behaviour must be byte-for-byte equivalent in Playwright smoke tests.

## Steps

### Step 1: Safety net first
Run `npm test` and record that it passes. Add 3 more Playwright tests that play a full Easy round by script: start, read `#hudNextTarget`, extract targets by dispatching pointer events across the drop-zone border (or using `?input=tap` from plan 002), and assert `#hudExtracted` reaches `12/12` and the results modal appears. These tests are the regression guard for the whole refactor.
**Verify**: `npm test` → pass.

### Step 2: Introduce esbuild with no code movement
Add `esbuild` as a devDependency. `scripts/build.mjs` bundles `game.js` as-is into `dist/game.min.js` (IIFE format, minified, sourcemap), copies static files into `dist/`, and rewrites `index.html` script tags to the minified file. Set Vercel `buildCommand` to `npm run build` and `outputDirectory` to `dist`.
**Verify**: `npm run build && npx serve dist -l 4174` then `npm test` against port 4174 (set `PLAYWRIGHT_BASE_URL`) → pass.

### Step 3: Extract modules one at a time
Move code out of the IIFE into `src/*.js` ES modules, one module per commit, running `npm test` after each. Suggested order (lowest coupling first): `src/util/sanitize.js` (`sanitizePlainText`, `sanitizeHttpsUrl`), `src/rng.js` (seeded RNG and daily date helper `getLagosDateString`), `src/sound.js` (`SoundEngine`), `src/storage.js` (every localStorage read/write helper, keeping existing key names exactly), `src/embed.js`, `src/leaderboard.js`, `src/achievements.js`, `src/ui/*.js` for modals, then `src/main.js` as the entry. Keep the exported function names identical to existing names. Do not change storage keys (`brainsweep_*`): existing players' data must survive.
**Verify** after each module: `npm test` → pass; `grep -c "localStorage" dist/game.min.js` unchanged or lower.

### Step 4: Unit tests for pure modules
Add `vitest`. Write unit tests for `rng.js` (same seed gives the same sequence; daily key for a fixed timestamp), `sanitize.js` (strips `<`, `>`, control characters, rejects non-https URLs), and `storage.js` (round-trips with a mocked `localStorage`).
**Verify**: `npx vitest run` → pass.

### Step 5: Remove inline script and unsafe-inline
Move the pre-paint inline script in `index.html` to `/boot.js` loaded without `defer` at the top of `<head>`. Replace inline `style="..."` attributes with classes. Then change the policy to `script-src 'self' https://cloud.umami.is https://plausible.io; style-src 'self'` (if some inline styles remain, keep `style-src 'unsafe-inline'` and note it; scripts are the priority). Keep `frame-ancestors *` for now (plan 004 replaces it).
**Verify**: Playwright test collects `console` messages and fails on any `Content Security Policy` violation across home, embed, developers and privacy pages.

### Step 6: Service worker from build output
Generate `CORE_ASSETS` and `CACHE_NAME` (hash of the asset list) in the build so the cache version can never be forgotten.
**Verify**: after build, `grep CACHE_NAME dist/sw.js` shows a hash-based name; offline test: Playwright `context.setOffline(true)` after first load, reload, home still renders.

## Test plan
Playwright round-play tests (Step 1) plus vitest units (Step 4). Pattern: plan 001 smoke tests.

## Done criteria
- [ ] `npm run build`, `npm test`, `npx vitest run` exit 0
- [ ] `wc -c dist/game.min.js` is at most 60 percent of the original `game.js` size
- [ ] No `unsafe-inline` in `script-src`
- [ ] Existing localStorage keys unchanged (`grep -rhn "brainsweep_" src | sort -u` matches the key list captured in Step 1)
- [ ] Status row updated

## STOP conditions
- Any Playwright round test fails after a module move and the cause is not obvious within two attempts: revert that module move and report.
- Vercel project settings (not just `vercel.json`) control the CSP header and cannot be changed from the repo: report where the header lives.
- A storage key would change: STOP.

## Maintenance notes
Future features go in modules, never back into one file. Review diffs for accidental storage key renames. Keep `dist/` out of git; Vercel builds it.

