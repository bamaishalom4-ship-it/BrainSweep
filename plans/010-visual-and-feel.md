# Plan 010: Add a clean brand-friendly skin, game-feel polish and a roomier standalone layout

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If any "STOP conditions" item occurs, stop and report; do not improvise. When done, update this plan's status row in `plans/README.md`. Work on a branch named `advisor/010-visual-and-feel`; commit per step; do NOT push or open a PR unless told to.
>
> **Drift check (run first)**: see the hash list in "Project context" below.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: 002, 003
- **Category**: direction
- **Planned at**: site build `brainsweep-pwa-v37`, 2026-12-09

## Why this matters

The retro amber CRT look is memorable but is the only real style (other themes recolour it), and it uses much of the small widget space for decoration. Publishers need a lighter skin that matches their brand, and the game needs satisfying feedback (juice) so the first 60 seconds feel good enough to replay. The standalone site also leaves large empty areas on desktop.

## Project context (read first; this plan is self-contained)

BrainSweep is a 60-second number puzzle game by MadeByKubo (Nigeria), live at https://brainsweep-tau.vercel.app/ on Vercel. It is a **static, framework-free site**: `index.html`, `styles.css`, `config.js`, `analytics.js`, `game.js` (about 5,250 lines, one IIFE, vanilla JS), `sw.js` (offline service worker, cache name `brainsweep-pwa-v37`), `manifest.json`, `developers/` (Publisher Developer Kit and embed generator), `privacy-policy/`, `terms-of-service/`. Fonts are local (`fonts/press-start-2p-latin.woff2`, `fonts/vt323-latin.woff2`).

**Product direction (decided by the owner):** BrainSweep is becoming a paid **engagement and retention widget** for both **blogs/websites and mobile/web apps**. Publishers embed it, readers/users play a 60-second round, and publishers get engagement, rewards and reporting. The owner plans to charge publishers. The retro amber CRT look is the default skin but must not be the only one.

**Already built (do not rebuild):** `?embed=true` mode; URL params `difficulty, theme, pattern, daily, brand_logo, brand_color, sponsor_text, cta_text, cta_url, consent, whitelabel, domain`; sanitizers `sanitizePlainText` and `sanitizeHttpsUrl` (`game.js` ~4190-4210); `applyEmbedUrlParams()` (`game.js` ~4212); `state` object (`game.js` ~374); host messaging `postEmbedEvent(type, payload)` in `game.js:49` which calls `BrainSweepAnalytics.postEmbedMessage` in `analytics.js:275`, emitting `{source:'brainsweep', type, payload}` with targetOrigin `'*'` for types `ready` (game.js ~4313), `start` (~2001), `end` (~2227), `cta_click` (~3138); consent-gated analytics via `BrainSweepAnalytics.track` (Umami); `checkEmbedDomainLicense()` in `analytics.js:113` (allows ALL domains when `allowedEmbedDomains` in `config.js` is empty, which it is); leaderboard calls a Google Apps Script URL held in `config.js` as `leaderboardApiUrl`; daily seeded board (Africa/Lagos date), streak, achievements, share, PWA.

**Code conventions to match:** 2-space indent, single quotes, semicolons, `const`/`let`, small named functions inside the IIFE, failures swallowed with `try { ... } catch { /* ignore */ }`, never send email/username/PII to analytics, no new third-party runtime dependencies in the browser bundle, no inline event handlers, accessible names kept (`aria-label`, `title`), `prefers-reduced-motion` and the in-game Reduced Motion setting respected.

**Hard rules for every plan:** never commit secrets (use Vercel environment variables; only variable NAMES appear in code and docs); never change core gameplay rules, scoring, difficulty values or the seeded daily board generation unless the plan says so; the game must keep working offline and when opened directly (not embedded); keep the existing Home tab copy and layout.

**Drift check (no git SHA was available to the advisor, so use content hashes of the deployed files at planning time, 2026-12-09):** `game.js` md5 `b346cc57552ed60c02521a520ddb0920`, `analytics.js` `4a66f37e81fcfb5bbc84bc44418194ab`, `config.js` `ada4659de0d26d9ac58b25499405fde4`, `styles.css` `43405cb583582026b0c781a697cbb991`, `index.html` `7a74e3fcd26512b5a7df646d1927f4f8`, `sw.js` `f005c7f566fb746f85f6cb72ede37fcf`. Run `md5sum` on each in-scope file. If a hash differs, the owner has changed it since planning: re-read the "Current state" excerpts against the live file and STOP if they no longer match. Plans after 001 may legitimately differ because earlier plans changed the files; in that case verify the excerpt's logic, not its line number.

## Current state
- Themes are defined in `COLOR_THEMES` (keys `amber, green, cyan, magenta, clear`), applied by `applyColorTheme(name, persist)`; `brand_color` overrides accents (`state.brandColor`). `clear` is a high-contrast plain sans-serif theme with no scanlines and larger radius.
- Decorative text and chrome: `SYS://BRAINSWEEP_V1.1` subtitle, scanline overlay `.crt-scanlines`, pixel fonts Press Start 2P and VT323.
- The game has sound (`SoundEngine`), reduced-motion and large-number settings, and ghost-trail spawn layers.
- On desktop the Home card is a narrow column on a black page.

## Scope
**In scope:** `styles.css` (theme variables, new `clean` skin, layout), theme definitions in the theme module/section, small effect code in the extraction and end-of-round paths, `developers/` theme options, tests and screenshots.
**Out of scope:** gameplay rules, Home tab copy (kept as the owner trimmed it), the retro skin's identity (it remains the default).

## Steps
### Step 1: Design tokens
Move colours, radii, borders and fonts into CSS custom properties (`--bg`, `--fg`, `--accent`, `--surface`, `--radius`, `--border-w`, `--font-display`, `--font-body`, `--scanlines: 0|1`). Every theme sets these only. No component may hard-code a colour afterwards.
**Verify**: `grep -nE "#[0-9a-fA-F]{3,6}" styles.css` returns only the token definitions.
### Step 2: Clean skin
Add skin `clean` (light and dark variants via `prefers-color-scheme`): rounded 12px cards, 1px borders, system UI font stack for text, numbers in a bold tabular font, no scanlines, soft shadows, accent from `brand_color` (derive hover and disabled shades with `color-mix`). Add `?skin=retro|clean` and a widget attribute `data-skin`. Contrast must meet WCAG AA (4.5:1 for text) with any valid `brand_color`: if the chosen accent fails against its text colour, auto-pick black or white text.
**Verify**: Playwright takes screenshots of home and a mid-round state for `retro` and `clean` at 360x480 and 1280x800; vitest checks the contrast helper against 10 sample colours.
### Step 3: Game feel
Add, all disabled when Reduced Motion is on and each costing under 2 ms per frame: a short pixel burst at the point where a correct number leaves the arena; a combo counter that appears at 3 correct in a row and fades; a brief red edge flash and shake for a decoy (the "-1.0s" text already exists, keep it); a timer pulse in the last 10 seconds; an end-of-round count-up of the score; a tiny haptic via `navigator.vibrate(15)` on a correct flick when available and not reduced-motion. Sound: add a distinct low tone for decoy and a rising tone per streak step using the existing `SoundEngine`; keep the mute setting.
**Verify**: Playwright run with reduced motion: no particle elements created; without: at least one particle element after a correct extraction; vitest not required.
### Step 4: Standalone desktop layout
For viewports wider than 900px, place the Daily card, streak and a mini leaderboard (top 5 for today) in a right-hand column beside the game card; keep the single column under 900px. Do not change the phone layout.
### Step 5: End screen with one next action
After a round show: score, personal best change, a single primary button chosen by state (`Play again`, `Try Daily`, or the publisher CTA from `cta_text`), and the share button as secondary.
## Test plan
Screenshot tests stored under `tests/__screenshots__`, contrast unit tests, reduced-motion test. Pattern: plan 001.
## Done criteria
- [ ] Tests pass; screenshots for both skins show no clipped text at 320px width
- [ ] All colours come from tokens (grep check above)
- [ ] Round frame time stays under 16 ms on a mid-range profile (Playwright trace spot check) with effects on
- [ ] Status row updated
## STOP conditions
- Effects reduce frame rate noticeably: remove the particle burst first and report.
- Any change would alter the Home tab text or the retro skin's default look without the owner asking.
## Maintenance notes
New publishers will ask for brand-specific skins; keep skins as token sets only so a new skin is a 20-line change.

