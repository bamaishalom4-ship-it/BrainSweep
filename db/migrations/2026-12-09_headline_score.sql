-- Part C Migration: Add unified headline points score and supporting stats to rounds.
-- Non-destructive & additive: existing rows keep working via COALESCE(points, score).
-- DO NOT apply automatically to production; review and run manually when ready.

alter table if exists rounds
  add column if not exists points int null,
  add column if not exists found_count int null,
  add column if not exists max_streak int null,
  add column if not exists mistakes int null;

create index if not exists idx_rounds_points_board
  on rounds (difficulty, is_daily, daily_key, coalesce(points, score) desc, time_ms asc);
