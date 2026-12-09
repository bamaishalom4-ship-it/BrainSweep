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
