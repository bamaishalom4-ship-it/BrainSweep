# Plan 001: Establish a lint, syntax-check and browser smoke-test baseline

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If any "STOP conditions" item occurs, stop and report; do not improvise. When done, update this plan's status row in `plans/README.md`. Work on a branch named `advisor/001-test-baseline`; commit per step; do NOT push or open a PR unless told to.
>
> **Drift check (run first)**: see the hash list in "Project context" below.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests
- **Planned at**: site build `brainsweep-pwa-v37`, 2026-12-09

## Why this matters

The project has no package.json, no linter and no tests that were visible from the deployed site. Every later plan changes a 5,000-line game file, so without a safety net a weaker executor can silently break gameplay, the embed mode or offline play. This plan adds only tooling and tests; it changes no game behaviour.

## Project context (read first; this plan is self-contained)

BrainSweep is a 60-second number puzzle game by MadeByKubo (Nigeria), live at https://brainsweep-tau.vercel.app/ on Vercel. It is a **static, framework-free site**: `index.html`, `styles.css`, `config.js`, `analytics.js`, `game.js` (about 5,250 lines, one IIFE, vanilla JS), `sw.js` (offline service worker, cache name `brainsweep-pwa-v37`), `manifest.json`, `developers/` (Publisher Developer Kit and embed generator), `privacy-policy/`, `terms-of-service/`. Fonts are local (`fonts/press-start-2p-latin.woff2`, `fonts/vt323-latin.woff2`).

**Product direction (decided by the owner):** BrainSweep is becoming a paid **engagement and retention widget** for both **blogs/websites and mobile/web apps**. Publishers embed it, readers/users play a 60-second round, and publishers get engagement, rewards and reporting. The owner plans to charge publishers. The retro amber CRT look is the default skin but must not be the only one.

**Already built (do not rebuild):** `?embed=true` mode; URL params `difficulty, theme, pattern, daily, brand_logo, brand_color, sponsor_text, cta_text, cta_url, consent, whitelabel, domain`; sanitizers `sanitizePlainText` and `sanitizeHttpsUrl` (`game.js` ~4190-4210); `applyEmbedUrlParams()` (`game.js` ~4212); `state` object (`game.js` ~374); host messaging `postEmbedEvent(type, payload)` in `game.js:49` which calls `BrainSweepAnalytics.postEmbedMessage` in `analytics.js:275`, emitting `{source:'brainsweep', type, payload}` with targetOrigin `'*'` for types `ready` (game.js ~4313), `start` (~2001), `end` (~2227), `cta_click` (~3138); consent-gated analytics via `BrainSweepAnalytics.track` (Umami); `checkEmbedDomainLicense()` in `analytics.js:113` (allows ALL domains when `allowedEmbedDomains` in `config.js` is empty, which it is); leaderboard calls a Google Apps Script URL held in `config.js` as `leaderboardApiUrl`; daily seeded board (Africa/Lagos date), streak, achievements, share, PWA.

**Code conventions to match:** 2-space indent, single quotes, semicolons, `const`/`let`, small named functions inside the IIFE, failures swallowed with `try { ... } catch { /* ignore */ }`, never send email/username/PII to analytics, no new third-party runtime dependencies in the browser bundle, no inline event handlers, accessible names kept (`aria-label`, `title`), `prefers-reduced-motion` and the in-game Reduced Motion setting respected.

**Hard rules for every plan:** never commit secrets (use Vercel environment variables; only variable NAMES appear in code and docs); never change core gameplay rules, scoring, difficulty values or the seeded daily board generation unless the plan says so; the game must keep working offline and when opened directly (not embedded); keep the existing Home tab copy and layout.

**Drift check (no git SHA was available to the advisor, so use content hashes of the deployed files at planning time, 2026-12-09):** `game.js` md5 `b346cc57552ed60c02521a520ddb0920`, `analytics.js` `4a66f37e81fcfb5bbc84bc44418194ab`, `config.js` `ada4659de0d26d9ac58b25499405fde4`, `styles.css` `43405cb583582026b0c781a697cbb991`, `index.html` `7a74e3fcd26512b5a7df646d1927f4f8`, `sw.js` `f005c7f566fb746f85f6cb72ede37fcf`. Run `md5sum` on each in-scope file. If a hash differs, the owner has changed it since planning: re-read the "Current state" excerpts against the live file and STOP if they no longer match. Plans after 001 may legitimately differ because earlier plans changed the files; in that case verify the excerpt's logic, not its line number.

## Current state

- There is no build step. Vercel serves the repo root as static files. Confirm in the repo whether `package.json`, `vercel.json` or `.github/` already exist; if they do, extend them instead of replacing them.
- Entry points: `index.html` loads `config.js`, `analytics.js`, `game.js` (all `defer`). Embed mode is `index.html?embed=true`.
- `game.js` runs inside one IIFE, so its functions are not importable by unit tests. This plan therefore tests through a real browser (Playwright), not through unit imports.

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| Install | `npm install` | exit 0 |
| Syntax check | `npm run check` | exit 0 |
| Lint | `npm run lint` | exit 0 |
| Smoke tests | `npm test` | all pass |
| Serve locally | `npx serve . -l 4173` | site at http://localhost:4173 |

## Scope

**In scope:** create `package.json`, `eslint.config.js`, `playwright.config.js`, `tests/smoke.spec.js`, `.gitignore` additions (`node_modules/`, `test-results/`, `playwright-report/`), `README.md` section "Development".
**Out of scope:** any change to `game.js`, `analytics.js`, `config.js`, `styles.css`, `index.html`, `sw.js`. If lint reports errors in them, configure the rule as `warn` or add an ignore comment in `eslint.config.js`; do NOT edit those files.

## Steps

### Step 1: package.json
Create a private package (`"private": true`, `"type": "module"`) with devDependencies `eslint`, `@eslint/js`, `globals`, `@playwright/test`, `serve`. Scripts: `"check": "node --check game.js && node --check analytics.js && node --check config.js && node --check sw.js"`, `"lint": "eslint ."`, `"test": "playwright test"`, `"serve": "serve . -l 4173"`.
**Verify**: `npm install && npm run check` → exit 0.

### Step 2: ESLint
Flat config using `@eslint/js` recommended and `globals.browser`. Declare globals `BRAINSWEEP_CONFIG` as writable. Treat `no-unused-vars` and `no-empty` as `warn`.
**Verify**: `npm run lint` → exit 0 (warnings allowed).

### Step 3: Playwright config
`playwright.config.js` with `webServer: { command: 'npx serve . -l 4173', url: 'http://localhost:4173', reuseExistingServer: true }`, `use.baseURL: 'http://localhost:4173'`, projects `chromium` (desktop 1280x800) and `mobile` (viewport 390x844, `hasTouch: true`). Run `npx playwright install chromium`.

### Step 4: Smoke tests (`tests/smoke.spec.js`)
Write these tests; use existing element IDs: `#setupModal`, `#btnTapToPlayAction`, `#hudTimer`, `#hudExtracted`, `#embedSponsorBar`, `#embedSponsorTextEl`, `#unlicensedEmbedOverlay`, `#cookieConsentBanner`, `#gameCanvas`.
1. **Home loads**: `/` has title containing `BrainSweep`, `#setupModal` has class `active`, no `pageerror` events during 3 seconds.
2. **Embed loads**: `/?embed=true&difficulty=hard&theme=green` sets `document.documentElement.dataset.embed === 'true'`, `#cookieConsentBanner` is hidden, `#unlicensedEmbedOverlay` is hidden.
3. **Sponsor params are sanitized**: `/?embed=true&sponsor_text=<b>Hi</b>` shows text without angle brackets in `#embedSponsorTextEl`; `brand_logo=http://insecure.example/x.png` (http, not https) leaves the logo hidden.
4. **Embed posts messages**: load a tiny host page via `page.setContent` that embeds `http://localhost:4173/?embed=true` in an iframe and records `message` events whose `data.source === 'brainsweep'`; assert a `ready` message arrives.
5. **No analytics without consent**: in embed mode without `consent=1`, assert no request to `cloud.umami.is` (use `page.on('request')`).
6. **Service worker registers**: after load, `navigator.serviceWorker.getRegistration()` resolves truthy (skip on `http://localhost` if the registration is conditional on https; check `game.js` for the condition first).
**Verify**: `npm test` → all tests pass on both projects. If a selector does not exist, STOP (see below).

### Step 5: Document
Add a "Development" section to `README.md` (create if missing) listing the four commands above.

## Test plan
The smoke tests above are the deliverable. Pattern: standard `@playwright/test` `test('name', async ({ page }) => {...})`.

## Done criteria
- [ ] `npm run check`, `npm run lint`, `npm test` all exit 0
- [ ] `git status` shows only in-scope files changed
- [ ] `plans/README.md` status row updated

## STOP conditions
- A selector named above does not exist in `index.html`: report the real ID, do not guess.
- Making a test pass requires editing a game file.
- `sw.js` registration only happens on https and cannot be tested locally: skip test 6 and note it.

## Maintenance notes
Every later plan adds its own Playwright tests to `tests/`. Keep the suite under 60 seconds. Run `npm test` before merging anything.

