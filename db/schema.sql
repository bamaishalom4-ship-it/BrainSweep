-- Plan 004 Step 1: Publisher registry and domain allow-list schema (Neon Postgres)
-- Apply to a Neon dev branch before running Steps 2-6.

create extension if not exists pgcrypto;

create table if not exists publishers (
  id uuid primary key default gen_random_uuid(),
  pub_key text unique not null,          -- public key like pk_live_xxxxx, safe to put in embeds
  name text not null,
  contact_email text not null,
  plan text not null default 'free' check (plan in ('free', 'pro', 'business')),
  status text not null default 'active' check (status in ('active', 'suspended')),
  allow_localhost boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists publisher_domains (
  publisher_id uuid not null references publishers(id) on delete cascade,
  domain text not null,                  -- stored lowercase without leading 'www.'
  primary key (publisher_id, domain)
);

create index if not exists idx_publisher_domains_domain on publisher_domains (domain);

-- Plan 005 Step 1: Validated score backend tables (additive)

create table if not exists players (
  player_id text primary key,
  username text not null,
  email_hash text null,
  marketing_opt_in boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists marketing_contacts (
  player_id text primary key references players(player_id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now()
);

create table if not exists rounds (
  round_id text primary key,
  player_id text not null,
  publisher_id uuid null references publishers(id) on delete set null,
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard')),
  is_daily boolean not null default false,
  daily_key text null,
  started_at timestamptz not null default now(),
  finished_at timestamptz null,
  score int null,
  time_ms int null,
  status text not null default 'started' check (status in ('started', 'accepted', 'rejected', 'imported'))
);

create index if not exists idx_rounds_board on rounds (difficulty, is_daily, daily_key, score desc);
create index if not exists idx_rounds_publisher on rounds (publisher_id, difficulty, status);

create table if not exists rate_limits (
  bucket_key text not null,
  window_hour timestamptz not null,
  count int not null default 1,
  primary key (bucket_key, window_hour)
);

-- Plan 006 Step 1: Privacy-safe per-publisher daily rollups & dashboard tokens

create table if not exists events (
  id bigserial primary key,
  publisher_id uuid null references publishers(id) on delete cascade,
  type text not null,
  difficulty text not null default 'all',
  day date not null,
  count int not null default 1,
  unique (publisher_id, type, difficulty, day)
);

create index if not exists idx_events_pub_day on events (publisher_id, day);

create table if not exists unique_players_daily (
  publisher_id uuid not null references publishers(id) on delete cascade,
  day date not null,
  player_hash text not null,
  primary key (publisher_id, day, player_hash)
);

create table if not exists dashboard_tokens (
  token_hash text primary key,
  publisher_id uuid not null references publishers(id) on delete cascade,
  label text not null default 'default',
  created_at timestamptz not null default now()
);

-- Plan 007 Step 1: Publisher reward rules, grants, and secret verify API keys

create table if not exists publisher_api_secrets (
  secret_hash text primary key,
  publisher_id uuid not null references publishers(id) on delete cascade,
  label text not null default 'default',
  created_at timestamptz not null default now()
);

create table if not exists reward_rules (
  id uuid primary key default gen_random_uuid(),
  publisher_id uuid not null references publishers(id) on delete cascade,
  kind text not null check (kind in ('score_at_least', 'complete_daily', 'streak_days')),
  threshold int not null default 1,
  difficulty text null check (difficulty in ('easy', 'medium', 'hard')),
  label text not null,
  payload jsonb not null default '{}'::jsonb,
  show_code_in_game boolean not null default false,
  once_per_player_per_day boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists idx_reward_rules_pub on reward_rules (publisher_id, active);

create table if not exists reward_grants (
  id uuid primary key default gen_random_uuid(),
  publisher_id uuid not null references publishers(id) on delete cascade,
  player_id text not null,
  rule_id uuid not null references reward_rules(id) on delete cascade,
  round_id text not null,
  day date not null,
  granted_at timestamptz not null default now()
);

create unique index if not exists idx_reward_grants_daily_unique
  on reward_grants (publisher_id, player_id, rule_id, day);

-- Plan 008 Step 1: Billing subscriptions and idempotent Paystack webhook ledger

create table if not exists subscriptions (
  id uuid primary key default gen_random_uuid(),
  publisher_id uuid not null references publishers(id) on delete cascade,
  provider text not null default 'paystack' check (provider in ('paystack')),
  provider_customer_code text null,
  provider_subscription_code text null,
  provider_reference text unique null,
  plan text not null check (plan in ('free', 'pro', 'business')),
  billing_interval text not null default 'monthly' check (billing_interval in ('monthly', 'annual')),
  status text not null default 'pending' check (status in ('pending', 'active', 'past_due', 'canceled')),
  grace_until timestamptz null,
  current_period_end timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists billing_events (
  provider_event_id text primary key,
  provider text not null default 'paystack',
  event_type text not null,
  processed_at timestamptz not null default now()
);

-- Plan 009 Step 3b: Optional Web Push reminder subscriptions

create table if not exists push_subscriptions (
  player_id text primary key,
  endpoint text unique not null,
  p256dh text not null,
  auth text not null,
  preferred_hour int not null default 18 check (preferred_hour >= 0 and preferred_hour <= 23),
  last_sent_day date null,
  created_at timestamptz not null default now()
);
