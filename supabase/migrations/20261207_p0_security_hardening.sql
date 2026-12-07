-- Migration P0 Sécurité (idempotente) — À exécuter dans Supabase SQL Editor
-- 1) Expiration des sessions (90 jours)
alter table if exists public.sessions
  add column if not exists expires_at timestamptz;

update public.sessions
set expires_at = coalesce(created_at, now()) + interval '90 days'
where expires_at is null;

alter table if exists public.sessions
  alter column expires_at set default (now() + interval '90 days'),
  alter column expires_at set not null;

-- 2) Index de performance & unicité pour upsertEntitlement (onConflict: email,pack_id)
create unique index if not exists entitlements_unique on public.entitlements (email, pack_id);
create index if not exists access_tokens_expires_at on public.access_tokens (expires_at);
create index if not exists sessions_expires_at on public.sessions (expires_at);

-- 3) Table newsletter sécurisée hors Sanity public (pour migrer les 394 abonnés RGPD)
create table if not exists public.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  status text not null default 'active' check (status in ('active', 'unsubscribed')),
  subscribed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists newsletter_subscribers_status on public.newsletter_subscribers (status);

-- 4) Activation de Row Level Security (aucune policy publique -> accès backend service_role uniquement)
alter table if exists public.entitlements enable row level security;
alter table if exists public.access_tokens enable row level security;
alter table if exists public.sessions enable row level security;
alter table if exists public.newsletter_subscribers enable row level security;
