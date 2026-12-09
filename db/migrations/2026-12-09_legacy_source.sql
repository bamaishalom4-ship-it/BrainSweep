-- Additive migration: add source column to rounds so legacy Apps Script imports
-- are clearly tagged and cleanly reversible via --rollback.
-- Apply AFTER db/migrations/2026-12-09_headline_score.sql.
-- DO NOT apply automatically to production; review and run manually when ready.

alter table if exists rounds
  add column if not exists source text null;

create index if not exists idx_rounds_source
  on rounds (source)
  where source is not null;
