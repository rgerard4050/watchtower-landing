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

-- Sprint 4: only independently corroborated, thresholded regional aggregates;
-- no ticket identifiers, individual quotes, personal information or contributor IDs.
alter table public.ticket_facility_links add column source_reference text,
  add column export_sha256 text check(export_sha256 is null or export_sha256 ~ '^[a-f0-9]{64}$'),
  add column approved_by uuid references public.operators(id);
create table public.ticket_operator_config_audit (
  id bigint generated always as identity primary key,
  operator_id uuid not null references public.operators(id),
  kind text not null check(kind in ('facility','bounds')),
  action text not null check(action in ('approve','deactivate')),
  evidence_reference text not null check(length(trim(evidence_reference)) between 1 and 500),
  previous_record jsonb,
  next_record jsonb not null,
  recorded_at timestamptz not null default now()
);
alter table public.ticket_operator_config_audit enable row level security;
revoke all on public.ticket_operator_config_audit from public,anon,authenticated,service_role;
create function public.ticket_public_index()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare rows jsonb; facilities jsonb;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then raise exception using errcode='42501',message='Server authorization required.';end if;
  -- One fixed current-day window; the existing benchmark is the only median engine.
  select coalesce(jsonb_agg(to_jsonb(g)||b.value order by g.region_county,g.material_id,g.grade_id,g.unit),'[]'::jsonb) into rows
  from (
    select p.region_county,p.material_id,p.grade_id,p.unit
    from public.ticket_price_observations p
    join public.ticket_facility_links f on f.yard_id=p.yard_id and f.active
    where p.verification_tier='independently_corroborated' and p.ticket_date between current_date-30 and current_date
    group by p.region_county,p.material_id,p.grade_id,p.unit
    having count(distinct p.source_group)>=3
    order by p.region_county,p.material_id,p.grade_id,p.unit limit 500
  ) g cross join lateral (select public.ticket_region_benchmark(g.region_county,g.material_id,g.grade_id,g.unit,current_date) as value) b
  where b.value->>'status'='available';
  select coalesce(jsonb_agg(jsonb_build_object('yard_id',f.yard_id,'display_name',f.display_name,'region_county',f.region_county,'active',true,'operator_approved',true)
     order by f.region_county,f.display_name,f.yard_id),'[]'::jsonb) into facilities
  from (select yard_id,display_name,region_county from public.ticket_facility_links
    where active and approved_by is not null and source_reference is not null and export_sha256 is not null
      and yard_id ~ '^place-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    order by region_county,display_name,yard_id limit 500) f;
  return jsonb_build_object('benchmarks',rows,'facilities',facilities,'as_of',current_date);
end $$;

create function public.ticket_operator_review_queue(p_operator uuid,p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare tickets jsonb; facilities jsonb; bounds jsonb;
begin
  perform public.operator_require_valuation_access(p_operator);
  if p_offset is null or p_offset not between 0 and 100000 then raise exception using errcode='22023',message='Invalid review page.';end if;
  -- Only opted-in receipts are reviewable for publication. No raw receipt bytes,
  -- seller identity, free-text OCR fields or contributor UUIDs are returned.
  select coalesce(jsonb_agg(jsonb_build_object(
    'ticket_id',t.id,'status',t.status,'near_duplicate',t.near_duplicate,'ticket_date',t.ticket_date,
    'yard_id',t.yard_id,'ticket_total',t.receipt->>'ticket_total','self_uploaded',t.owner_id=p_operator,
    'reasons',t.receipt->'reasons','lines',(select coalesce(jsonb_agg(jsonb_build_object(
      'material_id',l->>'material_id','grade_id',l->>'grade_id','quantity',l->>'normalized_quantity',
      'unit',l->>'normalized_unit','line_total',l->>'line_total','issues',l->'issues')),'[]'::jsonb) from jsonb_array_elements(t.receipt->'lines') l))
    order by t.created_at,t.id),'[]'::jsonb) into tickets
  from (select i.* from public.ticket_ingestions i
    where i.publication_consent and i.private_copy_of is null
      and (i.status='needs_review' or i.near_duplicate or
        (i.status='verified_math_and_yard' and i.ticket_date between current_date-90 and current_date
          and exists(select 1 from public.ticket_price_observations p where p.ticket_id=i.id)
          and not exists(select 1 from public.ticket_dry_run_reviews r where r.ticket_id=i.id)))
    order by i.created_at,i.id offset p_offset limit 50) t;
  select coalesce(jsonb_agg(to_jsonb(f) order by f.region_county,f.display_name,f.yard_id),'[]'::jsonb) into facilities
    from (select yard_id,display_name,region_county,source_group,active,approval_reference,source_reference,approved_by from public.ticket_facility_links order by region_county,display_name,yard_id limit 500) f;
  select coalesce(jsonb_agg(to_jsonb(b) order by b.material_id,b.unit),'[]'::jsonb) into bounds from public.ticket_material_price_bounds b;
  return jsonb_build_object('tickets',tickets,'facilities',facilities,'bounds',bounds);
end $$;

create function public.ticket_operator_review_facility(p_operator uuid,p_action text,p_record jsonb,p_evidence text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare old_row public.ticket_facility_links%rowtype; new_row public.ticket_facility_links%rowtype; key text:=p_record->>'yard_id';
begin
  perform public.operator_require_valuation_access(p_operator);
  if p_action is null or p_action not in ('approve','deactivate') or key is null or key !~ '^place-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or coalesce(length(trim(p_evidence)),0) not between 1 and 500 then raise exception using errcode='22023',message='Invalid facility approval.';end if;
  perform pg_advisory_xact_lock(hashtext('watchtower_ticket_review_v1'));
  select * into old_row from public.ticket_facility_links where yard_id=key for update;
  if p_action='deactivate' then
    if old_row.yard_id is null then raise exception using errcode='22023',message='Facility not found.';end if;
    update public.ticket_facility_links set active=false where yard_id=key;
  else
    if coalesce(length(trim(p_record->>'display_name')),0) not between 1 and 200
      or coalesce(length(trim(p_record->>'city')),0) not between 1 and 100
      or p_record->>'state' is distinct from 'FL'
      or coalesce(p_record->>'zip','') !~ '^[0-9]{5}$'
      or coalesce(p_record->>'region_county','') not in ('Marion, FL','Lake, FL','Sumter, FL','Citrus, FL','Alachua, FL')
      or coalesce(length(trim(p_record->>'source_group')),0) not between 1 and 500
      or coalesce(length(trim(p_record->>'source_reference')),0) not between 1 and 500
      or coalesce(p_record->>'export_sha256','') !~ '^[a-f0-9]{64}$'
      or jsonb_typeof(p_record->'aliases') is distinct from 'array'
      or jsonb_typeof(p_record->'grade_mappings') is distinct from 'array'
      then raise exception using errcode='22023',message='Incomplete canonical facility evidence.';end if;
    if jsonb_array_length(p_record->'aliases')>30 or jsonb_array_length(p_record->'grade_mappings') not between 1 and 200
      or exists(select 1 from jsonb_array_elements(p_record->'grade_mappings') g where
        coalesce(length(trim(g->>'raw_label')),0) not between 1 and 500 or coalesce(g->>'grade_id','') !~ '^[a-z0-9_.:-]{1,100}$'
        or coalesce(length(trim(g->>'material_id')),0) not between 1 and 100 or coalesce(length(trim(g->>'approval_reference')),0) not between 1 and 500)
      then raise exception using errcode='22023',message='Invalid facility grade mappings.';end if;
    -- Historical settlement identities cannot silently be reassigned to a different
    -- ownership group/county/grade map; reconcile them separately before any change.
    if old_row.yard_id is not null and exists(select 1 from public.ticket_price_observations where yard_id=key)
      and (old_row.source_group is distinct from p_record->>'source_group' or old_row.region_county is distinct from p_record->>'region_county'
        or old_row.grade_mappings is distinct from p_record->'grade_mappings')
      then raise exception using errcode='22023',message='Historical facility identity is locked; deactivate and reconcile evidence separately.';end if;
    insert into public.ticket_facility_links(yard_id,display_name,aliases,city,state,zip,region_county,source_group,approval_reference,grade_mappings,active,source_reference,export_sha256,approved_by)
    values(key,p_record->>'display_name',array(select jsonb_array_elements_text(p_record->'aliases')),p_record->>'city','FL',p_record->>'zip',
      p_record->>'region_county',p_record->>'source_group',p_evidence,p_record->'grade_mappings',true,p_record->>'source_reference',p_record->>'export_sha256',p_operator)
    on conflict(yard_id) do update set display_name=excluded.display_name,aliases=excluded.aliases,city=excluded.city,zip=excluded.zip,
      region_county=excluded.region_county,source_group=excluded.source_group,approval_reference=excluded.approval_reference,
      grade_mappings=excluded.grade_mappings,active=true,source_reference=excluded.source_reference,export_sha256=excluded.export_sha256,approved_by=excluded.approved_by;
  end if;
  select * into new_row from public.ticket_facility_links where yard_id=key;
  insert into public.ticket_operator_config_audit(operator_id,kind,action,evidence_reference,previous_record,next_record)
    values(p_operator,'facility',p_action,p_evidence,case when old_row.yard_id is not null then to_jsonb(old_row) end,to_jsonb(new_row));
  return jsonb_build_object('yard_id',key,'active',new_row.active);
end $$;

create function public.ticket_operator_review_bounds(p_operator uuid,p_action text,p_record jsonb,p_evidence text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare old_row public.ticket_material_price_bounds%rowtype; new_row public.ticket_material_price_bounds%rowtype;
  material text:=p_record->>'material_id'; u text:=p_record->>'unit'; lo numeric; hi numeric;
begin
  perform public.operator_require_valuation_access(p_operator);
  if p_action is null or p_action not in ('approve','deactivate') or coalesce(material,'') !~ '^[a-z0-9_]{1,100}$'
    or coalesce(u,'') not in ('lb','ea') or coalesce(length(trim(p_evidence)),0) not between 1 and 500
    then raise exception using errcode='22023',message='Invalid price bounds review.';end if;
  perform pg_advisory_xact_lock(hashtext('watchtower_ticket_review_v1'));
  select * into old_row from public.ticket_material_price_bounds b where b.material_id=material and b.unit=u for update;
  if p_action='deactivate' then
    if old_row.material_id is null then raise exception using errcode='22023',message='Price bound not found.';end if;
    update public.ticket_material_price_bounds b set active=false where b.material_id=material and b.unit=u;
  else
    if coalesce(p_record->>'min_price','') !~ '^(0|[1-9][0-9]{0,15})(\.[0-9]{1,8})?$'
      or coalesce(p_record->>'max_price','') !~ '^(0|[1-9][0-9]{0,15})(\.[0-9]{1,8})?$'
      then raise exception using errcode='22023',message='Malformed price bounds.';end if;
    lo:=(p_record->>'min_price')::numeric;hi:=(p_record->>'max_price')::numeric;
    if lo<=0 or hi<lo then raise exception using errcode='22023',message='Invalid price bounds.';end if;
    insert into public.ticket_material_price_bounds(material_id,unit,min_price,max_price,approval_reference,active)
      values(material,u,lo,hi,p_evidence,true) on conflict(material_id,unit) do update set
      min_price=excluded.min_price,max_price=excluded.max_price,approval_reference=excluded.approval_reference,active=true;
  end if;
  select * into new_row from public.ticket_material_price_bounds b where b.material_id=material and b.unit=u;
  insert into public.ticket_operator_config_audit(operator_id,kind,action,evidence_reference,previous_record,next_record)
    values(p_operator,'bounds',p_action,p_evidence,case when old_row.material_id is not null then to_jsonb(old_row) end,to_jsonb(new_row));
  return jsonb_build_object('material_id',material,'unit',u,'active',new_row.active);
end $$;

revoke all on function public.ticket_public_index(),public.ticket_operator_review_queue(uuid,integer),public.ticket_operator_review_facility(uuid,text,jsonb,text),public.ticket_operator_review_bounds(uuid,text,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.ticket_public_index(),public.ticket_operator_review_queue(uuid,integer),public.ticket_operator_review_facility(uuid,text,jsonb,text),public.ticket_operator_review_bounds(uuid,text,jsonb,text) to service_role;
-- Configuration mutations must pass an authenticated operator review RPC.
revoke insert,update on public.ticket_facility_links,public.ticket_material_price_bounds from service_role;
-- Only the purge owner can write/read this separate source. No join keys, free
-- text, exact ingestion timestamps, guest IDs, fingerprints or document pointers.
create table public.ticket_anonymous_market_stats (
  source_kind text not null default 'guest_opt_in_anonymous' check(source_kind='guest_opt_in_anonymous'),
  commodity_category text not null check(commodity_category ~ '^[a-z][a-z0-9_]{0,99}$'),
  normalized_weight_lb numeric(24,8) not null check(normalized_weight_lb>0),
  unit_price_usd_lb numeric(24,8) not null check(unit_price_usd_lb>0),
  total_payout_usd numeric(24,8) not null check(total_payout_usd>0),
  region_county text not null check(region_county in ('Marion, FL','Lake, FL','Sumter, FL','Citrus, FL','Alachua, FL')),
  ticket_date date not null
);
alter table public.ticket_anonymous_market_stats enable row level security;
revoke all on public.ticket_anonymous_market_stats from public,anon,authenticated,service_role;

-- Daily HMACs are produced by the server. No address or stable network identifier is stored.
create table public.ticket_guest_daily (
  usage_day date not null, ip_key text not null check(ip_key ~ '^[A-Za-z0-9_-]{43}$'),
  sessions integer not null default 0 check(sessions between 0 and 3),
  scans integer not null default 0 check(scans between 0 and 30),
  primary key(usage_day,ip_key)
);
alter table public.ticket_guest_daily enable row level security;
revoke all on public.ticket_guest_daily from public,anon,authenticated,service_role;

create function public.ticket_guest_active(p_owner uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.jwt()->>'role'='service_role' and exists(
    select 1 from public.ticket_guest_sessions where owner_id=p_owner and expires_at>now())
$$;

-- Serialized with record_ingestion, so a claim cannot leave an in-flight OCR result behind.
create function public.ticket_claim_guest(p_guest uuid,p_user uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare moved integer;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtext('watchtower_ticket_ingestion_v1'));
  if p_user is null or p_guest=p_user or not public.ticket_guest_active(p_guest)
    or exists(select 1 from public.ticket_guest_sessions where owner_id=p_user) then return -1; end if;
  update public.ticket_ingestions set owner_id=p_user,guest_stats_eligible=false where owner_id=p_guest;
  get diagnostics moved=row_count;
  update public.ticket_review_acknowledgements set owner_id=p_user where owner_id=p_guest;
  delete from public.ticket_guest_sessions where owner_id=p_guest;
  return moved;
exception when unique_violation then
  -- Preserve both sets of bookkeeping on conflicts, without partial transfer.
  return -1;
end $$;

-- Executed as the migration owner by pg_cron. No public RPC access.
create function public.ticket_purge_guests() returns void
language plpgsql security definer set search_path='' as $$
declare expired uuid[]; ids uuid[]; original uuid; successor uuid;
begin
  perform pg_advisory_xact_lock(hashtext('watchtower_ticket_ingestion_v1'));
  select array_agg(owner_id) into expired from public.ticket_guest_sessions where expires_at<=now();
  select array_agg(id) into ids from public.ticket_ingestions where owner_id=any(expired);
  -- One row per eligible weight line. Use the line payout so mixed receipts
  -- never multiply the ticket total. The same lock serializes claims and expiry.
  insert into public.ticket_anonymous_market_stats
    (commodity_category,normalized_weight_lb,unit_price_usd_lb,total_payout_usd,region_county,ticket_date)
  select b.material_id,(l->>'normalized_quantity')::numeric,(l->>'realized_unit_price')::numeric,
    (l->>'line_total')::numeric,f.region_county,t.ticket_date
  from public.ticket_ingestions t
  join public.ticket_facility_links f on f.yard_id=t.yard_id and f.active
    and f.region_county=t.receipt->>'region_county'
  cross join lateral jsonb_array_elements(t.receipt->'lines') l
  join public.ticket_material_price_bounds b on b.active and b.unit='lb'
    and b.material_id=l->>'material_id' and (l->>'realized_unit_price')::numeric between b.min_price and b.max_price
  where t.id=any(ids) and t.guest_stats_eligible and not t.publication_consent
    and t.status='verified_math_and_yard' and t.private_copy_of is null and not t.near_duplicate
    and l->>'normalized_unit'='lb' and l->'issues'='[]'::jsonb
    and b.material_id ~ '^[a-z][a-z0-9_]{0,99}$'
    and (l->>'normalized_quantity')::numeric>0 and (l->>'line_total')::numeric>0;
  delete from public.ticket_review_acknowledgements where ticket_id=any(ids);
  delete from public.ticket_duplicate_overrides where ticket_id=any(ids);
  delete from public.ticket_dry_run_reviews where ticket_id=any(ids);
  delete from public.ticket_price_observations where ticket_id=any(ids);
  delete from public.ticket_ingestions where id=any(ids) and private_copy_of is not null;
  -- Preserve other owners' private copies without promoting them to evidence.
  for original in select distinct private_copy_of from public.ticket_ingestions where private_copy_of=any(ids) loop
    select id into successor from public.ticket_ingestions where private_copy_of=original order by created_at,id limit 1;
    -- Release the unique primary hash before promoting an exact copy in this transaction.
    delete from public.ticket_ingestions where id=original;
    update public.ticket_ingestions set private_copy_of=null,composite_key=null,status='needs_review'
      where id=successor;
    update public.ticket_ingestions set private_copy_of=successor where private_copy_of=original;
  end loop;
  delete from public.ticket_ingestions where id=any(ids);
  delete from public.ticket_guest_sessions where owner_id=any(expired);
  delete from public.ticket_guest_daily where usage_day<(now() at time zone 'UTC')::date;
  delete from public.ticket_upload_usage where guest and usage_day<(now() at time zone 'UTC')::date
    and owner_id not in (select owner_id from public.ticket_guest_sessions);
end $$;
revoke all on function public.ticket_purge_guests() from public,anon,authenticated,service_role;

create function public.ticket_start_guest(p_owner uuid,p_ip text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then raise insufficient_privilege; end if;
  perform public.ticket_purge_guests();
  insert into public.ticket_guest_daily as d(usage_day,ip_key,sessions)
    values((now() at time zone 'UTC')::date,p_ip,1)
    on conflict(usage_day,ip_key) do update set sessions=d.sessions+1 where d.sessions<3;
  if not found then return false; end if;
  insert into public.ticket_guest_sessions(owner_id) values(p_owner);
  return true;
end $$;

create function public.ticket_guest_upload(p_owner uuid,p_count integer,p_ip text) returns boolean
language plpgsql security definer set search_path='' as $$
declare today date:=(now() at time zone 'UTC')::date;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtext('watchtower_ticket_guest_quota_v1'));
  if not public.ticket_guest_active(p_owner) or p_count not between 1 and 30 then return false; end if;
  insert into public.ticket_guest_daily(usage_day,ip_key) values(today,p_ip) on conflict do nothing;
  if (select scans from public.ticket_guest_daily where usage_day=today and ip_key=p_ip)+p_count>30 then return false; end if;
  if not public.ticket_reserve_upload(p_owner,p_count,true) then return false; end if;
  update public.ticket_guest_daily set scans=scans+p_count where usage_day=today and ip_key=p_ip;
  return true;
end $$;

revoke all on function public.ticket_guest_active(uuid),public.ticket_start_guest(uuid,text),
  public.ticket_guest_upload(uuid,integer,text),public.ticket_claim_guest(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ticket_guest_active(uuid),public.ticket_start_guest(uuid,text),
  public.ticket_guest_upload(uuid,integer,text),public.ticket_claim_guest(uuid,uuid) to service_role;

do $$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('ticket-guest-expiry','* * * * *','select public.ticket_purge_guests()');
  elsif version() not like '%PGlite%' then
    raise exception 'Staging guest retention requires pg_cron before installation.';
  end if;
end $$;
commit;
