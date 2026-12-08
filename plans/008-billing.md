# Plan 008: Add self-serve checkout and plan management for publishers

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If any "STOP conditions" item occurs, stop and report; do not improvise. When done, update this plan's status row in `plans/README.md`. Work on a branch named `advisor/008-billing`; commit per step; do NOT push or open a PR unless told to.
>
> **Drift check (run first)**: see the hash list in "Project context" below.

## Status

- **Priority**: P2
- **Effort**: L
- **Risk**: HIGH
- **Depends on**: 004, 006
- **Category**: direction
- **Planned at**: site build `brainsweep-pwa-v37`, 2026-12-09

## Why this matters

The owner plans to charge. Manual invoicing works for the first customers, but a paying product needs checkout, renewals, failed-payment handling and automatic plan changes in the publisher registry.

## Project context (read first; this plan is self-contained)

BrainSweep is a 60-second number puzzle game by MadeByKubo (Nigeria), live at https://brainsweep-tau.vercel.app/ on Vercel. It is a **static, framework-free site**: `index.html`, `styles.css`, `config.js`, `analytics.js`, `game.js` (about 5,250 lines, one IIFE, vanilla JS), `sw.js` (offline service worker, cache name `brainsweep-pwa-v37`), `manifest.json`, `developers/` (Publisher Developer Kit and embed generator), `privacy-policy/`, `terms-of-service/`. Fonts are local (`fonts/press-start-2p-latin.woff2`, `fonts/vt323-latin.woff2`).

**Product direction (decided by the owner):** BrainSweep is becoming a paid **engagement and retention widget** for both **blogs/websites and mobile/web apps**. Publishers embed it, readers/users play a 60-second round, and publishers get engagement, rewards and reporting. The owner plans to charge publishers. The retro amber CRT look is the default skin but must not be the only one.

**Already built (do not rebuild):** `?embed=true` mode; URL params `difficulty, theme, pattern, daily, brand_logo, brand_color, sponsor_text, cta_text, cta_url, consent, whitelabel, domain`; sanitizers `sanitizePlainText` and `sanitizeHttpsUrl` (`game.js` ~4190-4210); `applyEmbedUrlParams()` (`game.js` ~4212); `state` object (`game.js` ~374); host messaging `postEmbedEvent(type, payload)` in `game.js:49` which calls `BrainSweepAnalytics.postEmbedMessage` in `analytics.js:275`, emitting `{source:'brainsweep', type, payload}` with targetOrigin `'*'` for types `ready` (game.js ~4313), `start` (~2001), `end` (~2227), `cta_click` (~3138); consent-gated analytics via `BrainSweepAnalytics.track` (Umami); `checkEmbedDomainLicense()` in `analytics.js:113` (allows ALL domains when `allowedEmbedDomains` in `config.js` is empty, which it is); leaderboard calls a Google Apps Script URL held in `config.js` as `leaderboardApiUrl`; daily seeded board (Africa/Lagos date), streak, achievements, share, PWA.

**Code conventions to match:** 2-space indent, single quotes, semicolons, `const`/`let`, small named functions inside the IIFE, failures swallowed with `try { ... } catch { /* ignore */ }`, never send email/username/PII to analytics, no new third-party runtime dependencies in the browser bundle, no inline event handlers, accessible names kept (`aria-label`, `title`), `prefers-reduced-motion` and the in-game Reduced Motion setting respected.

**Hard rules for every plan:** never commit secrets (use Vercel environment variables; only variable NAMES appear in code and docs); never change core gameplay rules, scoring, difficulty values or the seeded daily board generation unless the plan says so; the game must keep working offline and when opened directly (not embedded); keep the existing Home tab copy and layout.

**Drift check (no git SHA was available to the advisor, so use content hashes of the deployed files at planning time, 2026-12-09):** `game.js` md5 `b346cc57552ed60c02521a520ddb0920`, `analytics.js` `4a66f37e81fcfb5bbc84bc44418194ab`, `config.js` `ada4659de0d26d9ac58b25499405fde4`, `styles.css` `43405cb583582026b0c781a697cbb991`, `index.html` `7a74e3fcd26512b5a7df646d1927f4f8`, `sw.js` `f005c7f566fb746f85f6cb72ede37fcf`. Run `md5sum` on each in-scope file. If a hash differs, the owner has changed it since planning: re-read the "Current state" excerpts against the live file and STOP if they no longer match. Plans after 001 may legitimately differ because earlier plans changed the files; in that case verify the excerpt's logic, not its line number.

## Current state
- Publisher plans exist in the database (plan 004: `free`, `pro`, `business`; status `active|suspended`).
- The Developer Kit has a licence request form that currently only collects details.
- The owner is in Nigeria. Local cards and bank transfers matter.

## Decisions to confirm with the owner before coding (ask; do not guess)
1. Prices and currency per plan (suggested: price in USD and NGN).
2. Recommended providers: **Paystack** (Nigerian cards, bank transfer, recurring plans) for NGN, and **Stripe** for international customers if Stripe supports the owner's business setup. If only one provider is wanted, use Paystack first.

## Scope
**In scope:** `api/billing/checkout.js`, `api/billing/webhook.js`, `api/billing/portal.js` (provider-dependent), `db/schema.sql` additive (`subscriptions`), the publisher sign-up page `get-started/index.html`, tests with provider test mode. Env var NAMES only: `PAYSTACK_SECRET_KEY`, `PAYSTACK_WEBHOOK_SECRET` (Paystack signs webhooks with the secret key), `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.
**Out of scope:** tax/VAT calculation (document it as an open question), refunds UI.

## Steps
### Step 1: Sign-up flow
`/get-started/`: publisher name, work email, domains (1-5), plan choice. On submit create the publisher with `plan = 'free'`, `status = 'active'` and return the pub key immediately (free tier works without payment).
### Step 2: Checkout
`POST /api/billing/checkout { pubKey, plan, interval }` creates a hosted checkout session at the provider (never handle card data yourself) and returns its URL. Store a pending `subscriptions` row.
### Step 3: Webhooks
`POST /api/billing/webhook`: verify the provider signature **before** parsing (Paystack: HMAC SHA-512 of the raw body with the secret key compared to `x-paystack-signature`; Stripe: use the official library's `constructEvent`). Handle: payment success -> set plan; payment failure -> `past_due` with a 7-day grace then downgrade to `free`; cancellation -> downgrade at period end. Make handlers idempotent using the provider event id (unique column).
### Step 4: Plan limits
Count plays (from plan 006 rollups) and show usage on the dashboard. Do not hard-stop play at the limit in this plan: show a warning at 80 percent and email the owner a weekly list (script), because a blocked widget on a customer's site is worse than a late invoice.
### Step 5: Documentation and terms
Update the Developer Kit and `terms-of-service/` with pricing, plan limits, the grace policy and cancellation (owner approves wording; mark as DRAFT).
## Test plan
vitest: signature verification (valid and invalid), idempotent event replay, state transitions. Use provider test keys; never run live payments in tests.
## Done criteria
- [ ] Tests pass; a webhook with a bad signature returns 401 and changes nothing
- [ ] `grep -rn "sk_live\|SECRET" --include=*.js .` shows only env var names, no values
- [ ] Status row updated
## STOP conditions
- Prices or provider not confirmed by the owner: stop before Step 2.
- You are asked to store card numbers: refuse.
## Maintenance notes
Review provider webhooks monthly for missed events and run a reconcile script comparing provider subscriptions to the database.

