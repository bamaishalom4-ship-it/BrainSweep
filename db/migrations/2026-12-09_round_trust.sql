-- Additive migration: track server scoring trust level on rounds
-- ('verified_replay' for event-log replayed rounds, 'legacy_client' for older cached clients).
-- DO NOT apply automatically to production; review and run manually when ready.

alter table if exists rounds
  add column if not exists trust text null;

create index if not exists idx_rounds_trust
  on rounds (trust)
  where trust is not null;
