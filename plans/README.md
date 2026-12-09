# BrainSweep implementation plans

Generated 2026-12-09 from an audit of https://brainsweep-tau.vercel.app/ (deployed files, Developer Kit page and rendered screenshots; the owner's private repo and the Google Apps Script backend were not available to the advisor). Each plan is self-contained: give Antigravity one plan file at a time, in the order below, and review its diff before moving on.

Goal: turn BrainSweep into a paid engagement and retention widget for blogs, websites and apps, with an appealing look.

## Execution order and status

| Plan | Title | Priority | Effort | Depends on | Status |
|------|-------|----------|--------|------------|--------|
| 001 | Lint, syntax check and browser smoke-test baseline | P1 | S | none | DONE |
| 002 | Widget loader, compact embed layout, two-way host messaging | P1 | L | 001 | DONE |
| 003 | ES modules, build step, tighter security policy | P2 | L | 001, 002 | DONE |
| 004 | Publisher keys and server-enforced licensing with tiers | P1 | L | 001, 002, 003 | BLOCKED (Neon Postgres database not provisioned; stopped after Step 1) |
| 005 | Validated score API replacing Apps Script | P1 | L | 001, 003 | TODO |
| 006 | Publisher analytics, dashboard and monthly reports | P2 | L | 004, 005 | TODO |
| 007 | Publisher rewards and host-scoped leaderboards | P1 | L | 004, 005 | TODO |
| 008 | Billing and plan management (Paystack, optional Stripe) | P2 | L | 004, 006 | TODO |
| 009 | Share cards, install prompt, opt-in reminders | P2 | M | 003, 005 | TODO |
| 010 | Clean brand skin, game feel, roomier desktop layout | P2 | M | 002, 003 | TODO |

Status values: TODO, IN PROGRESS, DONE, BLOCKED (reason), REJECTED (reason).

## Dependency notes

- 001 first: there are no tests today and the game is one 5,000-line file.
- 002 before 003 so the embed behaviour is fixed and covered by tests before the file is split.
- 004 and 005 are the business foundation (who is allowed to embed, and whether scores can be trusted). 006, 007 and 008 all need them.
- 010 can run in parallel with 005 to 009 once 003 is done, as it touches styles and effects, not servers.

## Decisions the owner must confirm before the marked plans

1. Database: plans assume Neon Postgres through Vercel (004, 005, 006, 007, 009).
2. Prices and currencies for `free`, `pro`, `business`, and whether to use Paystack only or Paystack plus Stripe (008).
3. Whether the `legacy` no-key embeds stay allowed for 90 days (004).
4. Whether Web Push reminders are wanted or only the in-game reminder (009).
5. Wording for privacy policy, terms and the data processing agreement after plans 006 and 008 (owner or lawyer approves).

## Findings considered and rejected

- Reducing the Home tab copy further: already trimmed by the owner and kept as is.
- Replacing the retro style entirely: it is the product's identity; plan 010 adds a second skin instead.
- postMessage payload leakage: payloads are sanitized and contain no personal data, so plan 002 only tightens the target origin.
- Rendering of leaderboard names: uses `textContent`, no injection risk found.

## Not audited

The private repository history, the Apps Script backend code, real gameplay balance and frame rate on low-end phones, server headers other than the ones returned on the home page, and legal text of the policy pages.
