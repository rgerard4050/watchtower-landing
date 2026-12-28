-- Local/staging proposal only; never apply to production automatically.
begin;
create table public.ticket_upload_usage (
  owner_id uuid not null,
  usage_day date not null,
  guest boolean not null,
  reserved integer not null check(reserved between 1 and 30),
  primary key(owner_id,usage_day)
);
create table public.ticket_review_acknowledgements (
  ticket_id uuid primary key references public.ticket_ingestions(id),
  owner_id uuid not null,
  acknowledged_at timestamptz not null default now()
);
alter table public.ticket_upload_usage enable row level security;
alter table public.ticket_review_acknowledgements enable row level security;
revoke all on public.ticket_upload_usage,public.ticket_review_acknowledgements from public,anon,authenticated,service_role;
-- Consume a durable reservation before OCR, including failed/duplicate attempts.
-- At most 30 per guest session lifetime and 150 across all guests per UTC day.
create function public.ticket_reserve_upload(p_owner uuid,p_count integer,p_guest boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare day_utc date:=(now() at time zone 'UTC')::date;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then raise exception using errcode='42501',message='Server authorization required.';end if;
  if p_guest is null or p_owner is null or p_count is null or p_count not between 1 and 30 then raise exception using errcode='22023',message='Invalid guest reservation.';end if;
  perform pg_advisory_xact_lock(hashtext('watchtower_ticket_guest_quota_v1'));
  if coalesce((select sum(reserved) from public.ticket_upload_usage where owner_id=p_owner and (p_guest or usage_day=day_utc)),0)+p_count>30
    or (p_guest and coalesce((select sum(reserved) from public.ticket_upload_usage where usage_day=day_utc and guest),0)+p_count>150) then return false;end if;
  insert into public.ticket_upload_usage(owner_id,usage_day,reserved,guest) values(p_owner,day_utc,p_count,p_guest)
  on conflict(owner_id,usage_day) do update set reserved=public.ticket_upload_usage.reserved+excluded.reserved;
  return true;
end $$;
-- A one-tap acknowledgement is an append-only private review event, not
-- correction, verification, a settlement observation or credit eligibility.
create function public.ticket_acknowledge_review(p_owner uuid,p_ticket uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then raise exception using errcode='42501',message='Server authorization required.';end if;
  if not exists(select 1 from public.ticket_ingestions where id=p_ticket and owner_id=p_owner and status='needs_review')
    then raise exception using errcode='42501',message='Review unavailable.';end if;
  insert into public.ticket_review_acknowledgements(ticket_id,owner_id) values(p_ticket,p_owner) on conflict(ticket_id) do nothing;
  return jsonb_build_object('status','needs_review','acknowledged',true,'reward_status','ineligible_review');
end $$;
revoke all on function public.ticket_reserve_upload(uuid,integer,boolean),public.ticket_acknowledge_review(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ticket_reserve_upload(uuid,integer,boolean),public.ticket_acknowledge_review(uuid,uuid) to service_role;
commit;
