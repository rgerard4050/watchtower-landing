begin;

create table if not exists public.pilot_authorizations (
  authorization_id uuid primary key default gen_random_uuid(),
  collection_id uuid not null references public.scan_collections(id) on delete restrict,
  scan_id uuid not null unique references public.scans(id) on delete restrict,
  authorized_operator_user_id uuid not null,
  designated_driver_user_id uuid not null,
  resident_user_id uuid not null,
  payment_mode text not null default 'nonpayable'
    check (payment_mode = 'nonpayable'),
  status text not null default 'active'
    check (status in ('active', 'revoked', 'consumed')),
  staging_verification_reference uuid not null,
  audit_reason text not null check (length(btrim(audit_reason)) between 1 and 500),
  authorized_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  revoked_at timestamptz,
  constraint pilot_auth_distinct_driver check (
    designated_driver_user_id is distinct from resident_user_id
    and designated_driver_user_id is distinct from authorized_operator_user_id
  ),
  constraint pilot_auth_valid_window check (expires_at > authorized_at)
);

create index if not exists pilot_authorizations_driver_status_idx
  on public.pilot_authorizations (designated_driver_user_id, status)
  where status = 'active';

alter table public.pilot_authorizations enable row level security;

revoke all on public.pilot_authorizations from public, anon, authenticated, service_role;
grant select, insert, update on public.pilot_authorizations to service_role;

create or replace function public.require_funded_resident_collection_pickup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_has_pilot_auth boolean := false;
  v_has_funding_reservation boolean := false;
begin
  if new.bounty_status = 'open'
    and old.bounty_status is distinct from 'open'
    and exists (
      select 1
      from public.scan_collections
      where staged_scan_id = new.id
    )
  then
    if not exists (
      select 1
      from public.scan_offer_estimates_private
      where scan_id = new.id
        and resident_offer_usd >= 40
    ) then
      raise exception using
        errcode = '22023',
        message = 'Estimated Resident offer must reach $40.00.';
    end if;

    select exists (
      select 1
      from public.pilot_authorizations pa
      join public.scan_collections sc on sc.id = pa.collection_id
      where pa.scan_id = new.id
        and sc.staged_scan_id = new.id
        and sc.status = 'STAGED_LOCKED'
        and pa.status = 'active'
        and pa.payment_mode = 'nonpayable'
        and pa.expires_at > clock_timestamp()
        and pa.designated_driver_user_id is distinct from pa.resident_user_id
        and pa.designated_driver_user_id is distinct from pa.authorized_operator_user_id
    ) into v_has_pilot_auth;

    if to_regclass('public.recovery_funding_reservations') is not null then
      execute
        'select exists (select 1 from public.recovery_funding_reservations where scan_id = $1)'
      into v_has_funding_reservation
      using new.id;
    end if;

    if not v_has_pilot_auth and not v_has_funding_reservation then
      raise exception using
        errcode = '55000',
        message = 'Verified funding is required before bounty publication.';
    end if;
  end if;

  return new;
end;
$$;

create table if not exists public.pilot_nonpayable_settlements (
  id uuid primary key default gen_random_uuid(),
  job_id bigint not null unique references public.jobs(id) on delete restrict,
  scan_id uuid not null unique references public.scans(id) on delete restrict,
  pilot_authorization_id uuid not null unique references public.pilot_authorizations(authorization_id) on delete restrict,
  intake_id uuid not null references public.intakes(id) on delete restrict,
  passport_id bigint not null references public.passports(id) on delete restrict,
  manifest_id bigint,
  payment_mode text not null default 'nonpayable' check (payment_mode = 'nonpayable'),
  payable boolean not null default false check (payable = false),
  estimated_gross_usd numeric(12,2) not null check (estimated_gross_usd >= 0),
  resident_allocation_usd numeric(12,2) not null check (resident_allocation_usd >= 0),
  driver_allocation_usd numeric(12,2) not null check (driver_allocation_usd >= 0),
  watchtower_allocation_usd numeric(12,2) not null check (watchtower_allocation_usd >= 0),
  actual_funds_transferred_usd numeric(12,2) not null default 0.00 check (actual_funds_transferred_usd = 0.00),
  recorded_at timestamptz not null default now()
);

alter table public.pilot_nonpayable_settlements enable row level security;

revoke all on public.pilot_nonpayable_settlements from public, anon, authenticated, service_role;
grant select, insert on public.pilot_nonpayable_settlements to service_role;

commit;
