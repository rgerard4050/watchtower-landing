-- HISTORICAL REFERENCE ONLY - DO NOT EXECUTE. Superseded by atomic event candidate; incompatible with some existing supplier schemas.
-- STAGING ONLY - FOUNDER APPROVAL REQUIRED BEFORE EXECUTION.
-- Creates the missing business profile and Stripe event ledger. It does not
-- activate WTWR redemption, grant a tier, create a charge, or touch production.

create table if not exists public.businesses (
  id uuid primary key default gen_random_uuid(),
  auth_id uuid not null unique references auth.users(id) on delete cascade,
  business_name text not null check (length(btrim(business_name)) between 1 and 200),
  contact_name text not null check (length(btrim(contact_name)) between 1 and 200),
  email text not null,
  phone text,
  notes text,
  requested_tier text check (requested_tier in ('Signal', 'Enforcer', 'Sentinel')),
  requested_interval text check (requested_interval in ('monthly', 'annual')),
  requested_addons text[] not null default '{}',
  tier text check (tier in ('Signal', 'Enforcer', 'Sentinel')),
  addons text[] not null default '{}',
  billing_status text not null default 'pending'
    check (billing_status in ('pending', 'payment_pending', 'active', 'trialing', 'past_due', 'payment_failed', 'canceled', 'unpaid', 'paused', 'incomplete', 'incomplete_expired')),
  stripe_customer_id text,
  stripe_subscription_id text,
  stripe_checkout_session_id text,
  billing_updated_at timestamptz,
  accepting_wtwr boolean not null default false,
  multiplier numeric not null default 1.00 check (multiplier between 1.00 and 3.00),
  redemption_cap_monthly numeric check (redemption_cap_monthly is null or redemption_cap_monthly > 0),
  wtwr_redeemed numeric not null default 0 check (wtwr_redeemed >= 0),
  disposal_cost_saved numeric not null default 0 check (disposal_cost_saved >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint businesses_requested_addons_check
    check (requested_addons <@ array['boost', 'featured']::text[]),
  constraint businesses_addons_check
    check (addons <@ array['boost', 'featured']::text[])
);

create unique index if not exists businesses_stripe_customer_id_key
  on public.businesses (stripe_customer_id) where stripe_customer_id is not null;
create unique index if not exists businesses_stripe_subscription_id_key
  on public.businesses (stripe_subscription_id) where stripe_subscription_id is not null;
create unique index if not exists businesses_stripe_checkout_session_id_key
  on public.businesses (stripe_checkout_session_id) where stripe_checkout_session_id is not null;

alter table public.businesses enable row level security;

drop policy if exists businesses_select_own on public.businesses;
create policy businesses_select_own on public.businesses
  for select to authenticated using (auth.uid() = auth_id);

drop policy if exists businesses_insert_own on public.businesses;
create policy businesses_insert_own on public.businesses
  for insert to authenticated with check (auth.uid() = auth_id);

drop policy if exists businesses_update_own_profile on public.businesses;
create policy businesses_update_own_profile on public.businesses
  for update to authenticated
  using (auth.uid() = auth_id)
  with check (auth.uid() = auth_id);

revoke all on table public.businesses from anon, authenticated;
grant select on table public.businesses to authenticated;
grant insert (
  auth_id, business_name, contact_name, email, phone, notes,
  requested_tier, requested_interval, requested_addons
) on public.businesses to authenticated;
grant update (
  business_name, contact_name, email, phone, notes,
  requested_tier, requested_interval, requested_addons, updated_at
) on public.businesses to authenticated;

create table if not exists public.stripe_webhook_events (
  event_id text primary key,
  event_type text not null,
  stripe_created_at timestamptz not null,
  processing_status text not null check (processing_status in ('processing', 'processed')),
  processed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.stripe_webhook_events enable row level security;
revoke all on table public.stripe_webhook_events from anon, authenticated;

comment on table public.stripe_webhook_events is
  'Service-role-only replay ledger for signature-verified Stripe webhook events.';
comment on column public.businesses.tier is
  'Verified entitlement tier. Browser clients cannot write this column.';
comment on column public.businesses.requested_tier is
  'Customer selection only; never an entitlement.';
