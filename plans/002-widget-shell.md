# Plan 002: Ship a drop-in widget loader, compact embed layout and two-way host messaging

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If any "STOP conditions" item occurs, stop and report; do not improvise. When done, update this plan's status row in `plans/README.md`. Work on a branch named `advisor/002-widget-shell`; commit per step; do NOT push or open a PR unless told to.
>
> **Drift check (run first)**: see the hash list in "Project context" below.

## Status

- **Priority**: P1
- **Effort**: L
- **Risk**: MED
- **Depends on**: 001
- **Category**: direction
- **Planned at**: site build `brainsweep-pwa-v37`, 2026-12-09

## Why this matters

Today a publisher must paste a raw iframe with a fixed 640px height. At 360x480 the Tap to Play button is clipped, the header uses about 150px, there is no floating launcher or popup mode, no auto-resize, and the host cannot send commands. These gaps block the blog and app use cases and are what a paying customer would see first.

## Project context (read first; this plan is self-contained)

BrainSweep is a 60-second number puzzle game by MadeByKubo (Nigeria), live at https://brainsweep-tau.vercel.app/ on Vercel. It is a **static, framework-free site**: `index.html`, `styles.css`, `config.js`, `analytics.js`, `game.js` (about 5,250 lines, one IIFE, vanilla JS), `sw.js` (offline service worker, cache name `brainsweep-pwa-v37`), `manifest.json`, `developers/` (Publisher Developer Kit and embed generator), `privacy-policy/`, `terms-of-service/`. Fonts are local (`fonts/press-start-2p-latin.woff2`, `fonts/vt323-latin.woff2`).

**Product direction (decided by the owner):** BrainSweep is becoming a paid **engagement and retention widget** for both **blogs/websites and mobile/web apps**. Publishers embed it, readers/users play a 60-second round, and publishers get engagement, rewards and reporting. The owner plans to charge publishers. The retro amber CRT look is the default skin but must not be the only one.

**Already built (do not rebuild):** `?embed=true` mode; URL params `difficulty, theme, pattern, daily, brand_logo, brand_color, sponsor_text, cta_text, cta_url, consent, whitelabel, domain`; sanitizers `sanitizePlainText` and `sanitizeHttpsUrl` (`game.js` ~4190-4210); `applyEmbedUrlParams()` (`game.js` ~4212); `state` object (`game.js` ~374); host messaging `postEmbedEvent(type, payload)` in `game.js:49` which calls `BrainSweepAnalytics.postEmbedMessage` in `analytics.js:275`, emitting `{source:'brainsweep', type, payload}` with targetOrigin `'*'` for types `ready` (game.js ~4313), `start` (~2001), `end` (~2227), `cta_click` (~3138); consent-gated analytics via `BrainSweepAnalytics.track` (Umami); `checkEmbedDomainLicense()` in `analytics.js:113` (allows ALL domains when `allowedEmbedDomains` in `config.js` is empty, which it is); leaderboard calls a Google Apps Script URL held in `config.js` as `leaderboardApiUrl`; daily seeded board (Africa/Lagos date), streak, achievements, share, PWA.

**Code conventions to match:** 2-space indent, single quotes, semicolons, `const`/`let`, small named functions inside the IIFE, failures swallowed with `try { ... } catch { /* ignore */ }`, never send email/username/PII to analytics, no new third-party runtime dependencies in the browser bundle, no inline event handlers, accessible names kept (`aria-label`, `title`), `prefers-reduced-motion` and the in-game Reduced Motion setting respected.

**Hard rules for every plan:** never commit secrets (use Vercel environment variables; only variable NAMES appear in code and docs); never change core gameplay rules, scoring, difficulty values or the seeded daily board generation unless the plan says so; the game must keep working offline and when opened directly (not embedded); keep the existing Home tab copy and layout.

**Drift check (no git SHA was available to the advisor, so use content hashes of the deployed files at planning time, 2026-12-09):** `game.js` md5 `b346cc57552ed60c02521a520ddb0920`, `analytics.js` `4a66f37e81fcfb5bbc84bc44418194ab`, `config.js` `ada4659de0d26d9ac58b25499405fde4`, `styles.css` `43405cb583582026b0c781a697cbb991`, `index.html` `7a74e3fcd26512b5a7df646d1927f4f8`, `sw.js` `f005c7f566fb746f85f6cb72ede37fcf`. Run `md5sum` on each in-scope file. If a hash differs, the owner has changed it since planning: re-read the "Current state" excerpts against the live file and STOP if they no longer match. Plans after 001 may legitimately differ because earlier plans changed the files; in that case verify the excerpt's logic, not its line number.

## Current state

- `index.html` renders the game chrome: `.top-bar` with `#brandSubtitle` (text `SYS://BRAINSWEEP_V1.1`), the `.hud-bar`, `.top-actions` (`#btnHint` Locate, `#btnSound`, `#btnInfo`, `#btnMenu`, `#btnReset`), `.center-target-dock`, `.extraction-frame` with `#arenaContainer` and `#tapToPlayOverlay` (button `#btnTapToPlayAction`), `.extracted-tray`, footer.
- Embed mode adds `body.embed-mode` and `html[data-embed="true"]` in `applyEmbedUrlParams()` (`game.js` ~4277). CSS for embed lives in `styles.css` under selectors beginning `.embed-mode` or `[data-embed]`; search for them.
- Messaging out only, via `postEmbedEvent` (`game.js:49`) -> `analytics.js:275`:
```js
window.parent.postMessage({ source: 'brainsweep', type, payload: sanitizeProps(payload) }, '*');
```
- The arena canvas uses `touch-action: none` (`styles.css:648`).
- The Developer Kit (`developers/index.html`) generates only an `<iframe ... >` snippet (template string near line 713) and documents `ready|start|end|cta_click`.
- In a 360x480 viewport the `#btnTapToPlayAction` button is partly outside the visible frame (verified by screenshot at planning time).

## Commands you will need
`npm run check`, `npm run lint`, `npm test` (from plan 001); `npm run serve`.

## Scope
**In scope:** `styles.css` (embed-only rules), `game.js` (embed-only code paths, message listener, resize reporting, tap mode), `analytics.js` (`postEmbedMessage` target origin only), new `widget.js` at repo root, `developers/index.html` (snippet generator and docs), `sw.js` (bump cache version only), `tests/widget.spec.js` (create).
**Out of scope:** gameplay logic, scoring, the non-embedded Home layout, licensing and entitlements (plan 004), analytics endpoints.

## Steps

### Step 1: Compact embed layout
In `styles.css`, for `body.embed-mode`: hide `#brandSubtitle`, hide the version/brand block when the iframe height is under 560px (use `@media (max-height: 560px)` scoped to `.embed-mode`), reduce `.top-bar` padding, and let the arena flex to fill remaining height. The Tap to Play overlay, its button, `.extraction-frame` labels and the tray must be fully visible at **320x420, 360x480, 400x640 and 640x640**.
**Verify**: new Playwright test `embed fits` loads `/?embed=true` at each size and asserts `#btnTapToPlayAction` bounding box is inside the viewport and `document.documentElement.scrollHeight <= innerHeight`.

### Step 2: Auto-resize reporting
Behind `?autoresize=1` only: in `game.js`, after `applyEmbedUrlParams()`, create a `ResizeObserver` on `.app-shell` and call `postEmbedEvent('resize', { height: Math.ceil(shell.getBoundingClientRect().height) })`, debounced to once per animation frame. The embed must still render correctly when the host ignores the message.
**Verify**: Playwright host page records a `resize` message with a numeric `payload.height` > 200.

### Step 3: Inbound host commands
Add `window.addEventListener('message', handler)` active only when `state.isEmbedMode`. Accept only events where `event.source === window.parent` and `event.data && event.data.source === 'brainsweep-host'`. If a trusted host origin is known (use the same `getTrustedEmbedHost` logic in `analytics.js:64`; expose it on `BrainSweepAnalytics` if needed), also require `new URL(event.origin).hostname` to match it; if unknown, accept but log nothing. Supported `type`s: `pause`, `resume`, `start` (opens Tap to Play), `start_daily`, `set_theme` (value must be a key of `COLOR_THEMES`), `set_difficulty` (key of `DIFFICULTIES`), `get_state`. Reply with `postEmbedEvent('ack', { type, ok: true|false })`; `get_state` replies with `postEmbedEvent('state', { status: state.status, difficulty: state.difficulty, theme: state.theme, isDaily: state.isDailyMode })`. Ignore unknown types silently. Never eval or insert message data into the DOM.
**Verify**: Playwright host page posts `{source:'brainsweep-host',type:'get_state'}` to the iframe and receives a `state` message; posting `{type:'set_theme', value:'<script>'}` returns `ack` with `ok:false`.

### Step 4: Safer outbound target origin
In `analytics.js` `postEmbedMessage`, replace the hard-coded `'*'` with the host origin when it can be derived from `window.location.ancestorOrigins[0]` or `new URL(document.referrer).origin`; fall back to `'*'` only when neither exists (payloads are already sanitized and contain no PII). Keep the message shape unchanged.
**Verify**: existing test "Embed posts messages" from plan 001 still passes.

### Step 5: Tap mode (input alternative)
Add `state.tapMode` (default false). When true, tapping or clicking a number extracts it as if it had been flicked out (correct target = same success path; decoy = same penalty path). Reuse the existing extraction functions; find them by searching `game.js` for the function that handles a successful extraction and the decoy penalty (`-1.0s` logic). Enable via `?input=tap`, via a Settings toggle labelled "Tap mode", and automatically when `matchMedia('(pointer: coarse)')` is true and the embed is under 480px wide? **No: do not auto-enable**; keep it opt-in. Persist the toggle with the same storage helper used for `quickFlick`.
**Verify**: Playwright test with `?embed=true&input=tap`: start a round, click the number whose text equals `#hudNextTarget` (without `#`), and assert `#hudExtracted` increments.

### Step 6: Scroll-friendly touch
In embed mode on touch devices, keep `touch-action: none` on `#gameCanvas` only (the arena) and set `touch-action: pan-y` on the rest of the chrome so a reader can scroll past the widget when the gesture starts outside the arena. Do not change non-embed behaviour.
**Verify**: Playwright mobile project asserts computed `touch-action` is `pan-y` on `.top-bar` and `none` on `#gameCanvas` in embed mode, and `none`/unchanged on `/` (non-embed).

### Step 7: widget.js loader
Create `/widget.js` (plain ES2018, no dependencies, under 6 KB minified when later built). Behaviour:
- Reads its own `<script>` tag `data-*` attributes: `data-pub` (optional now, required after plan 004), `data-mode` = `inline` | `launcher` | `modal`, `data-target` (CSS selector for inline), `data-difficulty`, `data-theme`, `data-daily` (`1`), `data-input` (`tap`), `data-brand-color`, `data-sponsor-text`, `data-cta-text`, `data-cta-url`, `data-consent` (`1`), `data-trigger` (`click` | `delay:<seconds>` | `scroll:<percent>` | `exit-intent`), `data-label` (launcher text, default `Play`, max 16 chars).
- Builds the iframe URL from the same query params documented in the Developer Kit, always with `embed=true&autoresize=1`. Use `new URL` and `searchParams.set` so values are encoded.
- `inline`: inserts the iframe into the `data-target` element (or after the script tag), width 100%, height from `resize` messages (start at 520).
- `launcher`: a fixed bottom-right button (44px minimum tap target, accessible name from the label, `aria-expanded`) that opens a panel (380x600 desktop, full-screen sheet under 520px wide) with a close button, Escape-to-close and focus return to the launcher. Lazy-create the iframe on first open.
- `modal`: same panel centred with a backdrop, opened by the trigger or `BrainSweep.open()`.
- Respects `prefers-reduced-motion` (no slide animation) and never opens more than once per session unless `BrainSweep.open()` is called (store a flag in `sessionStorage`).
- Public API: `window.BrainSweep = { open(), close(), on(type, fn), off(type, fn), send(type, value) }`; forwards iframe messages as `on` events and as `CustomEvent('brainsweep:<type>', { detail })` on `window`; `send` posts a `brainsweep-host` message to the iframe (Step 3).
- Only accepts messages from the iframe it created (`event.source === iframe.contentWindow` and origin equals the BrainSweep site origin derived from the script's own `src`).
- Iframe attributes: `title="BrainSweep game"`, `loading="lazy"`, `allow=""`, `referrerpolicy="strict-origin-when-cross-origin"`, no `sandbox` (the game needs same-origin storage; document this choice in a code comment).
**Verify**: Playwright test page that includes `<script src="/widget.js" data-mode="launcher" data-label="Play">`: launcher visible, click opens an iframe whose `src` contains `embed=true`, Escape closes it, focus returns to launcher; `inline` mode inserts one iframe into `data-target`.

### Step 8: Developer Kit update
In `developers/index.html`: add an "Embed method" selector (Script tag recommended, Iframe), generate the `<script async src="https://brainsweep-tau.vercel.app/widget.js" data-...>` snippet from the same form controls, add the new commands, events (`resize`, `ack`, `state`) and `BrainSweep` API to the docs tables. Keep the iframe snippet available.
**Verify**: Playwright opens `/developers/`, changes mode to launcher, and the generated snippet text contains `data-mode="launcher"`.

### Step 9: Cache version
In `sw.js` change `CACHE_NAME` from `brainsweep-pwa-v37` to `brainsweep-pwa-v38` and add `./widget.js` to `CORE_ASSETS`.
**Verify**: `npm run check` exit 0.

## Test plan
New `tests/widget.spec.js` with the tests named in each step. Pattern: `tests/smoke.spec.js` from plan 001.

## Done criteria
- [ ] `npm run check`, `npm run lint`, `npm test` exit 0 including the new tests
- [ ] The game is fully usable at 320x420 inside an iframe
- [ ] `grep -n "postMessage" analytics.js` shows no unconditional `'*'` when a host origin is available
- [ ] Non-embed `/` looks and plays exactly as before (existing smoke tests pass)
- [ ] Status row updated

## STOP conditions
- Step 5 cannot find a single extraction success/decoy path to reuse: report the function names found.
- The Developer Kit file is not at `developers/index.html`: report the real path.
- Any step requires editing gameplay rules.

## Maintenance notes
The message protocol is a public API for paying publishers: version it. Add `"v": 1` to every outbound and inbound message in a follow-up if a breaking change is ever needed. Plan 004 makes `data-pub` required for non-free features.

