# Plan 004: Add publisher keys and server-enforced licensing with plan tiers

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If any "STOP conditions" item occurs, stop and report; do not improvise. When done, update this plan's status row in `plans/README.md`. Work on a branch named `advisor/004-publisher-licensing`; commit per step; do NOT push or open a PR unless told to.
>
> **Drift check (run first)**: see the hash list in "Project context" below.

## Status

- **Priority**: P1
- **Effort**: L
- **Risk**: HIGH
- **Depends on**: 001, 002, 003
- **Category**: security
- **Planned at**: site build `brainsweep-pwa-v37`, 2026-12-09

## Why this matters

Licensing today is decorative: `allowedEmbedDomains` in the public `config.js` is empty, which allows every site, the check trusts the browser referrer, and one global list cannot represent separate customers or plans. To charge publishers you need a publisher key per customer, a registry of their allowed domains and plan, and enforcement on the server (framing permission and feature entitlements), so a customer cannot get paid features by editing a URL.

## Project context (read first; this plan is self-contained)

BrainSweep is a 60-second number puzzle game by MadeByKubo (Nigeria), live at https://brainsweep-tau.vercel.app/ on Vercel. It is a **static, framework-free site**: `index.html`, `styles.css`, `config.js`, `analytics.js`, `game.js` (about 5,250 lines, one IIFE, vanilla JS), `sw.js` (offline service worker, cache name `brainsweep-pwa-v37`), `manifest.json`, `developers/` (Publisher Developer Kit and embed generator), `privacy-policy/`, `terms-of-service/`. Fonts are local (`fonts/press-start-2p-latin.woff2`, `fonts/vt323-latin.woff2`).

**Product direction (decided by the owner):** BrainSweep is becoming a paid **engagement and retention widget** for both **blogs/websites and mobile/web apps**. Publishers embed it, readers/users play a 60-second round, and publishers get engagement, rewards and reporting. The owner plans to charge publishers. The retro amber CRT look is the default skin but must not be the only one.

**Already built (do not rebuild):** `?embed=true` mode; URL params `difficulty, theme, pattern, daily, brand_logo, brand_color, sponsor_text, cta_text, cta_url, consent, whitelabel, domain`; sanitizers `sanitizePlainText` and `sanitizeHttpsUrl` (`game.js` ~4190-4210); `applyEmbedUrlParams()` (`game.js` ~4212); `state` object (`game.js` ~374); host messaging `postEmbedEvent(type, payload)` in `game.js:49` which calls `BrainSweepAnalytics.postEmbedMessage` in `analytics.js:275`, emitting `{source:'brainsweep', type, payload}` with targetOrigin `'*'` for types `ready` (game.js ~4313), `start` (~2001), `end` (~2227), `cta_click` (~3138); consent-gated analytics via `BrainSweepAnalytics.track` (Umami); `checkEmbedDomainLicense()` in `analytics.js:113` (allows ALL domains when `allowedEmbedDomains` in `config.js` is empty, which it is); leaderboard calls a Google Apps Script URL held in `config.js` as `leaderboardApiUrl`; daily seeded board (Africa/Lagos date), streak, achievements, share, PWA.

**Code conventions to match:** 2-space indent, single quotes, semicolons, `const`/`let`, small named functions inside the IIFE, failures swallowed with `try { ... } catch { /* ignore */ }`, never send email/username/PII to analytics, no new third-party runtime dependencies in the browser bundle, no inline event handlers, accessible names kept (`aria-label`, `title`), `prefers-reduced-motion` and the in-game Reduced Motion setting respected.

**Hard rules for every plan:** never commit secrets (use Vercel environment variables; only variable NAMES appear in code and docs); never change core gameplay rules, scoring, difficulty values or the seeded daily board generation unless the plan says so; the game must keep working offline and when opened directly (not embedded); keep the existing Home tab copy and layout.

**Drift check (no git SHA was available to the advisor, so use content hashes of the deployed files at planning time, 2026-12-09):** `game.js` md5 `b346cc57552ed60c02521a520ddb0920`, `analytics.js` `4a66f37e81fcfb5bbc84bc44418194ab`, `config.js` `ada4659de0d26d9ac58b25499405fde4`, `styles.css` `43405cb583582026b0c781a697cbb991`, `index.html` `7a74e3fcd26512b5a7df646d1927f4f8`, `sw.js` `f005c7f566fb746f85f6cb72ede37fcf`. Run `md5sum` on each in-scope file. If a hash differs, the owner has changed it since planning: re-read the "Current state" excerpts against the live file and STOP if they no longer match. Plans after 001 may legitimately differ because earlier plans changed the files; in that case verify the excerpt's logic, not its line number.

## Current state

- `analytics.js:113-137` `checkEmbedDomainLicense()` returns `{ allowed: true }` when the allow-list is empty and otherwise compares the referrer or `ancestorOrigins[0]` hostname to the list. `isWhitelabelAuthorized()` (`analytics.js:139`) needs `?whitelabel=1` plus the domain being in the same global list.
- `game.js` ~4291-4305 applies the result: sets `state.embedLicensed` and shows `#unlicensedEmbedOverlay`. `state.embedLicensed === false` blocks starting rounds (`prepareArenaWithTapOverlay`, `game.js:1914`).
- Response header `frame-ancestors *` lets anyone frame the game.
- `config.js` is public and ships `allowedEmbedDomains: []`.

## Decisions already made by the owner
- Both blogs/websites and apps are customers; the product is paid.
- Backend: **Vercel Functions (Node.js) in the same repo, with a Postgres database from the Vercel Marketplace (Neon)**. Use the `@neondatabase/serverless` driver. If the owner has already chosen another database, STOP and ask.
- Plans (names only; prices are set in plan 008): `free`, `pro`, `business`.
  - `free`: embed works, "BrainSweep by MadeByKubo" credit shown, no whitelabel, no reward events, 5,000 plays per month.
  - `pro`: credit removable (whitelabel), reward events, publisher dashboard, 50,000 plays per month.
  - `business`: everything in pro, host-scoped leaderboards, unlimited plays, custom sponsor end-card.
- Existing embeds without a key keep working as a `legacy` free tier for 90 days so nobody breaks, then flip to a "get a key" overlay via a config flag `LEGACY_NO_KEY_ALLOWED` (environment variable).

## Commands you will need
`npm run check`, `npm run lint`, `npm test`, `npx vercel dev` (local functions), `npx vitest run`.
Environment variable NAMES to create in Vercel (never commit values): `DATABASE_URL`, `ENTITLEMENT_SIGNING_SECRET`, `ADMIN_API_TOKEN`, `LEGACY_NO_KEY_ALLOWED`.

## Scope
**In scope:** `api/` functions (new), `db/schema.sql` (new), `scripts/create-publisher.mjs` (new), `analytics.js` and `src/embed.js` (client use of entitlement), `widget.js` (pass `pub`), `vercel.json` (rewrites and headers), `developers/` (key field), `tests/`.
**Out of scope:** payments (plan 008), analytics collection (plan 006), score validation (plan 005).

## Steps

### Step 1: Schema
`db/schema.sql`:
```sql
create table publishers (
  id uuid primary key default gen_random_uuid(),
  pub_key text unique not null,          -- public key like pk_live_xxxxx, safe to put in embeds
  name text not null, contact_email text not null,
  plan text not null default 'free' check (plan in ('free','pro','business')),
  status text not null default 'active' check (status in ('active','suspended')),
  created_at timestamptz not null default now()
);
create table publisher_domains (
  publisher_id uuid references publishers(id) on delete cascade,
  domain text not null, primary key (publisher_id, domain)
);
```
Domains are stored lowercase without `www.`; subdomains match by suffix (same rule as `analytics.js:130-134`). Also allow `localhost` only when the publisher row has `allow_localhost = true` (add the column, default false).
**Verify**: apply to a Neon dev branch; `select count(*) from publishers;` → 0.

### Step 2: Embed gateway with real framing control
Add a Vercel rewrite `/embed` -> `/api/embed`. `api/embed.js` reads the `pub` query param, loads the publisher and domains, reads `index.html` from the build output, and returns it with `Content-Security-Policy: frame-ancestors https://<domain> https://*.<domain> ...` built from the registered domains (plus `'self'`). Unknown, suspended or missing `pub`: if `LEGACY_NO_KEY_ALLOWED=true` return the page with `frame-ancestors *`, else return `index.html` with `frame-ancestors 'self'` so it cannot be framed. All other query params pass through untouched. Cache: `Cache-Control: public, s-maxage=60`. Validate `pub` against `/^pk_(live|test)_[A-Za-z0-9]{16,40}$/` before any query; use parameterised queries only.
**Verify**: vitest unit test for the header builder (domain list -> exact header string, rejects values containing `;` or whitespace). Playwright: a host page on `http://localhost:4175` framing `/embed?pub=<test key>` succeeds only when `localhost` is registered.

### Step 3: Signed entitlement
`GET /api/entitlement?pub=<key>` returns JSON `{ plan, features: { whitelabel, rewards, leaderboards, customEndCard }, monthlyPlays, exp }` plus an HMAC-SHA256 signature using `ENTITLEMENT_SIGNING_SECRET` (use Node `crypto.createHmac`, compare with `timingSafeEqual`). `exp` is 15 minutes ahead. The client fetches it once at embed start, caches in `sessionStorage`, and applies it. The client cannot verify the signature (no secret in the browser); the signature exists so that the reward endpoint (plan 007) and the stats endpoint can trust values passed back from the client. Never put the secret in client code.
**Verify**: vitest: signature round-trip, tampered payload rejected, expired payload rejected.

### Step 4: Client enforcement
In the embed code: read `pub` from the URL; if present, fetch the entitlement and (a) show the credit unless `features.whitelabel`, (b) hide sponsor end-card CTA unless `features.customEndCard` or plan is `free` with default text, (c) ignore `?whitelabel=1` unless the entitlement allows it, (d) replace the `checkEmbedDomainLicense()` decision with the server decision (`/embed` already refused framing; keep the old function only as a fallback for legacy no-key embeds). If the fetch fails (offline), fall back to `free` behaviour, never to premium.
**Verify**: Playwright with route mocks for `/api/entitlement`: `free` shows `#embedCreatorCredit`, `pro` hides it, failed fetch shows it.

### Step 5: Admin script
`scripts/create-publisher.mjs --name --email --plan --domains a.com,b.com` inserts a publisher and prints the `pub_key`. It reads `DATABASE_URL` from the environment. Add `scripts/update-publisher.mjs` for plan, status and domain changes. Generate keys with `crypto.randomBytes(18).toString('base64url')`.
**Verify**: run against the dev database; `select pub_key, plan from publishers;` shows one row.

### Step 6: Developer Kit and widget
Add a "Publisher key" field to `developers/` and `data-pub` to `widget.js` so it builds `/embed?pub=...` instead of `/?embed=true...` when a key exists. Keep the old URL form working.
**Verify**: Playwright: snippet contains `data-pub="pk_test_..."` after typing a key.

## Test plan
vitest for header builder, signature, key validation. Playwright for framing, entitlement-driven credit, legacy fallback. Pattern: `tests/widget.spec.js` from plan 002.

## Done criteria
- [ ] `npm test` and `npx vitest run` exit 0
- [ ] A page on an unregistered domain cannot frame `/embed?pub=<key>` (Playwright asserts the iframe is blocked)
- [ ] `grep -rn "ENTITLEMENT_SIGNING_SECRET" --include=*.js .` appears only in `api/` and tests, never in client files or `dist/`
- [ ] `config.js` no longer needs `allowedEmbedDomains` for keyed embeds
- [ ] Status row updated

## STOP conditions
- Vercel static projects in this repo cannot run `api/` functions together with the build output (report the Vercel project settings).
- You find a secret value committed anywhere: report the file and line only; recommend rotation.
- The owner has not provisioned the database: stop after Step 1 and report.

## Maintenance notes
The pub key is public by design; security comes from server-side domain and plan checks, never from hiding it. Rotate `ENTITLEMENT_SIGNING_SECRET` by supporting two secrets at once for the 15 minute window. Domain changes must be audited (add a `changed_at` log in a later plan if disputes appear).

