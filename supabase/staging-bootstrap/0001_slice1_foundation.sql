-- WATCHTOWER STAGING-ONLY BOOTSTRAP: Production Slice 1 foundation.
--
-- This file is intentionally outside supabase/migrations so it cannot be
-- included by an ordinary `supabase db push`. Apply only to a confirmed,
-- empty, isolated staging project and only as part of the reviewed manifest.
--
-- Scope: auth-linked Residents and Drivers, minimal Scan/job prerequisites,
-- operator/Driver authorization helpers, RLS, explicit Data API grants, and
-- the scan bounty transition guard. No production data, payout, settlement,
-- marketplace, gamification, yard, or legacy completion behavior is included.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table public.residents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  name text,
  email text unique,
  address text,
  zip text,
  wallet_id text not null unique,
  subscriber boolean not null default false,
  wtwr_balance numeric(14,2) not null default 0 check (wtwr_balance >= 0),
  account_status text not null default 'active'
    check (account_status in ('active', 'suspended', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.drivers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  verification_status text not null default 'unverified'
    check (verification_status in ('unverified', 'verified', 'rejected', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.operators (
  id uuid primary key references auth.users(id) on delete cascade,
  name text,
  created_at timestamptz not null default now()
);

-- Compatibility tables required by the unchanged jobs migrations. Slice 1
-- never writes these: acceptance stops at jobs.status=PICKUP_VERIFIED.
create sequence public.intakes_number_seq;

create table public.intakes (
  id uuid primary key default gen_random_uuid(),
  intake_number text not null unique default
    ('INT-' || lpad(nextval('public.intakes_number_seq')::text, 8, '0')),
  created_at timestamptz not null default now(),
  operator text,
  owner_ref text,
  material text,
  grade text,
  confidence text,
  contamination text[],
  safety_flags text[],
  notes text,
  weight_lb numeric,
  price_per_lb numeric,
  gross_value numeric,
  resident_wtwr numeric,
  ai_provider text,
  ai_model text,
  ai_prompt_version text,
  ai_timestamp timestamptz,
  ai_raw_response jsonb,
  lat numeric,
  lng numeric,
  lifecycle_status text not null default 'PENDING'
    check (lifecycle_status in ('PENDING', 'ACQUIRED', 'REJECTED')),
  acquired_at timestamptz,
  photo_path text,
  resident_id uuid references public.residents(id)
);

create table public.passports (
  id bigint generated always as identity primary key,
  intake_id uuid references public.intakes(id),
  intake_number text,
  intake_created_at timestamptz,
  intake_operator text,
  intake_material text,
  lifecycle_status text not null default 'CREATED'
    check (lifecycle_status in ('CREATED', 'VERIFIED', 'REJECTED', 'RETIRED')),
  created_by text,
  photo_url text,
  resident_id uuid references public.residents(id),
  created_at timestamptz not null default now()
);

create table public.scans (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  resident_id uuid references public.residents(id),
  session_id text,
  summary text,
  items_seen jsonb,
  est_low numeric,
  est_high numeric,
  accepted_value numeric,
  accepted boolean not null default false,
  coaching_tip text,
  safety_warning text,
  lat numeric check (lat is null or lat between -90 and 90),
  lng numeric check (lng is null or lng between -180 and 180),
  location_accuracy_m numeric check (
    location_accuracy_m is null or
    (location_accuracy_m > 0 and location_accuracy_m <= 100)
  ),
  bounty_created boolean not null default false,
  bounty_status text check (
    bounty_status is null or
    bounty_status in ('open', 'claimed', 'completed', 'cancelled')
  ),
  pickup_photo_url text,
  pickup_photo_at timestamptz,
  pickup_lat numeric check (pickup_lat is null or pickup_lat between -90 and 90),
  pickup_lng numeric check (pickup_lng is null or pickup_lng between -180 and 180),
  claimed_by uuid references public.drivers(user_id),
  claimed_at timestamptz,
  completed_at timestamptz
);

create index scans_resident_id_idx on public.scans(resident_id);
create index scans_open_bounty_idx on public.scans(created_at)
  where bounty_status = 'open';
create index scans_claimed_by_idx on public.scans(claimed_by)
  where claimed_by is not null;

alter table public.residents enable row level security;
alter table public.drivers enable row level security;
alter table public.operators enable row level security;
alter table public.intakes enable row level security;
alter table public.passports enable row level security;
alter table public.scans enable row level security;

create or replace function public.is_operator()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((select auth.jwt()->>'is_anonymous')::boolean, false) = false
    and auth.uid() is not null
    and exists (
      select 1 from public.operators o where o.id = (select auth.uid())
    );
$function$;

create or replace function public.is_verified_driver()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((select auth.jwt()->>'is_anonymous')::boolean, false) = false
    and auth.uid() is not null
    and exists (
      select 1
      from public.drivers d
      where d.user_id = (select auth.uid())
        and d.verification_status = 'verified'
    );
$function$;

create policy residents_select_own on public.residents
for select to authenticated
using (
  coalesce((select auth.jwt()->>'is_anonymous')::boolean, false) = false
  and user_id = (select auth.uid())
);

create policy drivers_select_own on public.drivers
for select to authenticated
using (
  coalesce((select auth.jwt()->>'is_anonymous')::boolean, false) = false
  and user_id = (select auth.uid())
);

create policy operators_select_own on public.operators
for select to authenticated
using (
  coalesce((select auth.jwt()->>'is_anonymous')::boolean, false) = false
  and id = (select auth.uid())
);

create policy scans_resident_select_own on public.scans
for select to authenticated
using (
  coalesce((select auth.jwt()->>'is_anonymous')::boolean, false) = false
  and resident_id in (
    select r.id from public.residents r where r.user_id = (select auth.uid())
  )
);

create policy scans_verified_driver_select on public.scans
for select to authenticated
using (
  public.is_verified_driver()
  and (bounty_status = 'open' or claimed_by = (select auth.uid()))
);

create policy scans_operator_select on public.scans
for select to authenticated
using (public.is_operator());

-- Auth signup creates a non-privileged Resident profile only. Editable
-- user_metadata may supply display text, but never authorization state.
create or replace function private.handle_new_watchtower_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_name text;
begin
  v_name := nullif(trim(coalesce(new.raw_user_meta_data->>'name', '')), '');

  insert into public.residents (
    user_id,
    name,
    email,
    wallet_id,
    account_status
  ) values (
    new.id,
    v_name,
    lower(new.email),
    'WTWR-' || upper(left(replace(new.id::text, '-', ''), 12)),
    'active'
  )
  on conflict (user_id) do nothing;

  return new;
end;
$function$;

create trigger on_auth_user_created_watchtower_resident
after insert on auth.users
for each row execute function private.handle_new_watchtower_user();

create or replace function public.enforce_scan_bounty_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if old.bounty_status is not distinct from new.bounty_status then
    return new;
  end if;

  if not (
    (old.bounty_status is null and new.bounty_status = 'open')
    or (old.bounty_status = 'open' and new.bounty_status = 'claimed')
    or (old.bounty_status = 'claimed' and new.bounty_status = 'completed')
    or (old.bounty_status in ('open', 'claimed') and new.bounty_status = 'cancelled')
  ) then
    raise exception using errcode = '55000', message = 'Invalid scan bounty transition.';
  end if;

  if new.bounty_status = 'open' and (
    new.resident_id is null
    or new.pickup_photo_url is null
    or new.pickup_photo_at is null
    or new.pickup_lat is null
    or new.pickup_lng is null
    or new.location_accuracy_m is null
    or new.location_accuracy_m <= 0
    or new.location_accuracy_m > 100
  ) then
    raise exception using errcode = '22023', message = 'Open bounty requires Resident evidence and precise pickup location.';
  end if;

  if new.bounty_status = 'claimed' and (
    new.claimed_by is null or new.claimed_at is null
  ) then
    raise exception using errcode = '22023', message = 'Claimed bounty requires Driver ownership and timestamp.';
  end if;

  return new;
end;
$function$;

create trigger scans_bounty_transition_guard
before update of bounty_status on public.scans
for each row execute function public.enforce_scan_bounty_transition();

-- Explicit grants are required for new Supabase projects. RLS remains the
-- row-level authorization boundary for every authenticated SELECT below.
revoke all on public.residents, public.drivers, public.operators,
  public.intakes, public.passports, public.scans
  from public, anon, authenticated;

grant select on public.residents, public.drivers, public.operators,
  public.scans to authenticated;

grant select, insert, update, delete on public.residents, public.drivers,
  public.operators, public.intakes, public.passports, public.scans
  to service_role;

grant usage, select on sequence public.intakes_number_seq,
  public.passports_id_seq to service_role;

revoke all on function public.is_operator(), public.is_verified_driver(),
  public.enforce_scan_bounty_transition()
  from public, anon, authenticated, service_role;

grant execute on function public.is_operator(), public.is_verified_driver()
  to authenticated;

revoke all on function private.handle_new_watchtower_user()
  from public, anon, authenticated, service_role;

