-- Staging proposal only. Never apply to production or via blind db push.
-- Historical receipts are separate from live buyer-rate quotes and payouts.
begin;
create table public.ticket_facility_links (
  yard_id text primary key check (yard_id ~ '^place-[a-zA-Z0-9_-]{1,100}$'),
  display_name text not null,
  aliases text[] not null default '{}',
  city text not null,
  state text not null check (state = 'FL'),
  zip text not null check (zip ~ '^[0-9]{5}$'),
  region_county text not null check (region_county in ('Marion, FL','Lake, FL','Sumter, FL','Citrus, FL','Alachua, FL')),
  source_group text not null,
  approval_reference text not null check (length(approval_reference) between 1 and 500),
  grade_mappings jsonb not null default '[]' check (jsonb_typeof(grade_mappings) = 'array' and jsonb_array_length(grade_mappings) <= 200),
  active boolean not null default false
);
comment on table public.ticket_facility_links is 'Approved links to canonical Business Index places, not a second business directory. No unverified or automatically created facilities.';
create table public.ticket_guest_sessions (
  owner_id uuid primary key,
  expires_at timestamptz not null default (now()+interval '24 hours')
);
alter table public.ticket_guest_sessions enable row level security;
revoke all on public.ticket_guest_sessions from public,anon,authenticated,service_role;

create table public.ticket_ingestions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  document_hash text not null check (document_hash ~ '^[a-f0-9]{64}$'),
  perceptual_hash bit(64),
  perceptual_hash_variants bit(64)[] not null default '{}',
  same_sale_key text check(same_sale_key ~ '^[a-f0-9]{64}$'),
  private_copy_of uuid references public.ticket_ingestions(id) deferrable initially deferred,
  fingerprint_method text not null check (fingerprint_method in ('sha256+dct_phash64','sha256_only_pdf')),
  composite_key text check (composite_key ~ '^[a-f0-9]{64}$'),
  yard_id text references public.ticket_facility_links(yard_id),
  ticket_date date,
  receipt jsonb not null check (jsonb_typeof(receipt)='object'),
  status text not null check (status in ('verified_math_and_yard','needs_review','unverified_facility','duplicate_private_copy')),
  publication_consent boolean not null,
  guest_stats_eligible boolean not null default false,
  extraction_version text not null,
  near_duplicate boolean not null default false,
  created_at timestamptz not null default now(),
  check ((private_copy_of is not null) = (status='duplicate_private_copy')),
  check (private_copy_of is null or not publication_consent)
);
create unique index ticket_primary_document on public.ticket_ingestions(document_hash) where private_copy_of is null;
create unique index ticket_primary_composite on public.ticket_ingestions(composite_key) where private_copy_of is null;
create unique index ticket_owner_document on public.ticket_ingestions(owner_id,document_hash);
create unique index ticket_owner_copy on public.ticket_ingestions(owner_id,private_copy_of) where private_copy_of is not null;
create index ticket_same_sale on public.ticket_ingestions(same_sale_key) where private_copy_of is null;
create index ticket_ingestions_owner_date on public.ticket_ingestions(owner_id,ticket_date);
create table public.ticket_price_observations (
  observation_id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.ticket_ingestions(id),
  source_type text not null default 'user_scale_ticket' check (source_type='user_scale_ticket'),
  line_index integer not null check (line_index >= 0 and line_index < 100),
  material_id text not null,
  grade_id text not null check (grade_id ~ '^[a-z0-9_.:-]{1,100}$'),
  yard_id text not null references public.ticket_facility_links(yard_id),
  source_group text not null,
  region_county text not null,
  ticket_date date not null,
  quantity numeric(24,8) not null check (quantity > 0),
  unit text not null check (unit in ('lb','ea')),
  realized_unit_price numeric(24,8) not null check (realized_unit_price > 0),
  verification_tier text not null default 'verified_math_and_yard' check (verification_tier in ('verified_math_and_yard','independently_corroborated')),
  unique (ticket_id,line_index)
);
create index ticket_benchmark_lookup on public.ticket_price_observations(region_county,material_id,grade_id,unit,ticket_date,verification_tier);
create table public.ticket_dry_run_reviews (
  ticket_id uuid primary key references public.ticket_ingestions(id),
  reviewed_by uuid not null,
  evidence_reference text not null check (length(evidence_reference) between 1 and 500),
  reviewed_at timestamptz not null default now(),
  reward_status text not null check (reward_status in ('eligible_dry_run','ineligible_cap'))
);
comment on table public.ticket_dry_run_reviews is 'Eligibility only: no token amount, mint, wallet, transfer or financial transaction.';
-- No actual price limits are seeded. Approved evidence is required before a
-- material/unit can produce a benchmark observation; private tax records remain usable.
create table public.ticket_material_price_bounds (
  material_id text not null,unit text not null check(unit in ('lb','ea')),
  min_price numeric(24,8) not null check(min_price>0),
  max_price numeric(24,8) not null check(max_price>=min_price),
  approval_reference text not null check(length(trim(approval_reference)) between 1 and 500),
  active boolean not null default false,
  primary key(material_id,unit)
);
create table public.ticket_duplicate_overrides(
  ticket_id uuid primary key references public.ticket_ingestions(id),
  operator_id uuid not null references public.operators(id),
  evidence_reference text not null check(length(trim(evidence_reference)) between 1 and 500),
  reviewed_at timestamptz not null default now()
);
alter table public.ticket_material_price_bounds enable row level security;
alter table public.ticket_duplicate_overrides enable row level security;
revoke all on public.ticket_material_price_bounds,public.ticket_duplicate_overrides from public,anon,authenticated,service_role;
grant select,insert,update on public.ticket_material_price_bounds to service_role;
alter table public.ticket_facility_links enable row level security;
alter table public.ticket_ingestions enable row level security;
alter table public.ticket_price_observations enable row level security;
alter table public.ticket_dry_run_reviews enable row level security;
revoke all on public.ticket_facility_links,public.ticket_ingestions,public.ticket_price_observations,public.ticket_dry_run_reviews from public,anon,authenticated,service_role;
-- Only authorized provisioning by server role can maintain facility/grade links.
grant select,insert,update on public.ticket_facility_links to service_role;

create function public.ticket_resolve_facility(p_name text,p_city text,p_state text,p_zip text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare matches jsonb;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then raise exception using errcode='42501',message='Server authorization required.'; end if;
  if nullif(trim(p_name),'') is null or (nullif(trim(p_city),'') is null and nullif(trim(p_zip),'') is null)
    or (nullif(trim(p_state),'') is not null and upper(trim(p_state)) <> 'FL') then return null; end if;
  select jsonb_agg(to_jsonb(f)) into matches from (
    select l.* from public.ticket_facility_links l where l.active
      and (nullif(trim(p_city),'') is null or lower(trim(l.city))=lower(trim(p_city)))
      and (nullif(trim(p_zip),'') is null or l.zip=left(trim(p_zip),5))
      and exists(select 1 from unnest(array_prepend(l.display_name,l.aliases)) a(name)
        where lower(regexp_replace(trim(a.name),'\s+',' ','g'))=lower(regexp_replace(trim(p_name),'\s+',' ','g')))
    limit 2
  ) f;
  if jsonb_array_length(coalesce(matches,'[]'::jsonb))=1 then return matches->0; end if;
  return null;
end $$;

create function public.ticket_document_seen(p_owner uuid,p_hash text)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then raise exception using errcode='42501',message='Server authorization required.'; end if;
  return exists(select 1 from public.ticket_ingestions t where t.document_hash=p_hash and t.owner_id=p_owner);
end $$;

create function public.ticket_read_price_bounds()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then raise exception using errcode='42501',message='Server authorization required.';end if;
  return coalesce((select jsonb_agg(jsonb_build_object('material_id',material_id,'unit',unit,'min_price',min_price::text,'max_price',max_price::text,'approval_reference',approval_reference)) from public.ticket_material_price_bounds where active),'[]'::jsonb);
end $$;

create function public.ticket_record_ingestion(p_owner uuid,p_fingerprint jsonb,p_receipt jsonb,p_candidates jsonb,p_consent boolean,p_extraction_version text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  hash_value text:=p_fingerprint->>'document_hash';
  phash_value text:=p_fingerprint->>'perceptual_hash';
  composite text:=p_receipt->>'composite_key';
  same_sale text:=p_receipt->>'same_sale_key';
  variants bit(64)[];
  prior public.ticket_ingestions%rowtype;
  result_status text:=p_receipt->>'status';
  found_near boolean:=false;
  result_id uuid;
  facility public.ticket_facility_links%rowtype;
  candidate jsonb;
  reward text;
  guest_upload boolean:=p_fingerprint->'guest'='true'::jsonb;
  anonymous_opt_in boolean:=guest_upload and p_fingerprint->'anonymous_stats_consent'='true'::jsonb;
  eligible_lines integer:=0;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then raise exception using errcode='42501',message='Server authorization required.'; end if;
  if p_owner is null or p_consent is null or coalesce(hash_value,'') !~ '^[a-f0-9]{64}$'
    or (phash_value is not null and phash_value !~ '^[01]{64}$')
    or ((p_fingerprint->>'fingerprint_method'='sha256+dct_phash64') is distinct from (phash_value is not null))
    or p_extraction_version is distinct from 'ticket-extraction-v1'
    or coalesce(result_status,'') not in ('verified_math_and_yard','needs_review','unverified_facility')
    or jsonb_typeof(p_receipt) is distinct from 'object' or jsonb_typeof(p_candidates) is distinct from 'array'
    or jsonb_array_length(p_candidates)>100
    or length(p_receipt::text)>300000 then raise exception using errcode='22023',message='Invalid receipt evidence.'; end if;
  if jsonb_typeof(p_fingerprint->'perceptual_hash_variants') is distinct from 'array'
    or jsonb_array_length(p_fingerprint->'perceptual_hash_variants')>12
    or exists(select 1 from jsonb_array_elements_text(p_fingerprint->'perceptual_hash_variants') h where h !~ '^[01]{64}$')
    then raise exception using errcode='22023',message='Invalid perceptual hash variants.';end if;
  select coalesce(array_agg(h::bit(64)),'{}'::bit(64)[]) into variants from jsonb_array_elements_text(p_fingerprint->'perceptual_hash_variants') h;
  if (phash_value is null and cardinality(variants)<>0) or (phash_value is not null and not coalesce(phash_value::bit(64)=any(variants),false)) then
    raise exception using errcode='22023',message='Fingerprint variants do not match.';end if;
  -- Exact/composite duplicate copies are owner-private, never benchmark evidence.
  perform pg_advisory_xact_lock(hashtext('watchtower_ticket_ingestion_v1'));
  -- Legacy guest publication consent never implies anonymous retention.
  if guest_upload then p_consent:=false; end if;
  if guest_upload and not exists(select 1 from public.ticket_guest_sessions where owner_id=p_owner and expires_at>clock_timestamp()) then
    raise exception 'Guest session expired.';
  end if;
  if exists(select 1 from public.ticket_ingestions t where t.owner_id=p_owner and t.document_hash=hash_value) then
    return jsonb_build_object('status','duplicate','reward_status','ineligible_duplicate');
  end if;
  select * into prior from public.ticket_ingestions t where t.private_copy_of is null and (t.document_hash=hash_value or (composite is not null and t.composite_key=composite)) order by t.created_at,t.id limit 1;
  if prior.id is not null then
    if prior.owner_id=p_owner or exists(select 1 from public.ticket_ingestions where owner_id=p_owner and private_copy_of=prior.id) then
      return jsonb_build_object('status','duplicate','reward_status','ineligible_duplicate');
    end if;
    insert into public.ticket_ingestions(owner_id,document_hash,perceptual_hash,perceptual_hash_variants,fingerprint_method,composite_key,same_sale_key,private_copy_of,ticket_date,receipt,status,publication_consent,extraction_version)
    values(p_owner,hash_value,phash_value::bit(64),variants,p_fingerprint->>'fingerprint_method',composite,same_sale,prior.id,(p_receipt->>'ticket_date')::date,p_receipt,'duplicate_private_copy',false,p_extraction_version) returning id into result_id;
    return jsonb_build_object('status','duplicate_private_copy','ticket_id',result_id,'reward_status','ineligible_duplicate','publication_consent',false);
  end if;
  select exists(select 1 from public.ticket_ingestions t where t.private_copy_of is null
    and ((same_sale is not null and t.same_sale_key=same_sale) or exists(
      select 1 from unnest(variants) incoming(h)
      where t.perceptual_hash is not null and bit_count(t.perceptual_hash # incoming.h)<=5
        and (t.ticket_date=(p_receipt->>'ticket_date')::date
          or (t.receipt->>'ticket_total')::numeric=(p_receipt->>'ticket_total')::numeric)))) into found_near;
  if found_near then result_status:='needs_review'; end if;
  if p_receipt->>'yard_id' is not null then
    select * into facility from public.ticket_facility_links where yard_id=p_receipt->>'yard_id' and active;
  end if;
  if result_status='verified_math_and_yard' and (
    facility.yard_id is null or facility.region_county is distinct from p_receipt->>'region_county'
    or facility.source_group is distinct from p_receipt->>'source_group' or p_receipt->>'ticket_date' is null
    or p_receipt->>'math_consistent' is distinct from 'true'
    or p_receipt->'reasons' is distinct from '[]'::jsonb
  ) then raise exception using errcode='22023',message='Receipt verification does not match approved facility evidence.'; end if;
  insert into public.ticket_ingestions(owner_id,document_hash,perceptual_hash,perceptual_hash_variants,fingerprint_method,composite_key,same_sale_key,yard_id,ticket_date,receipt,status,publication_consent,extraction_version,near_duplicate)
  values(p_owner,hash_value,phash_value::bit(64),variants,p_fingerprint->>'fingerprint_method',composite,same_sale,facility.yard_id,(p_receipt->>'ticket_date')::date,p_receipt,result_status,p_consent,p_extraction_version,found_near)
  returning id into result_id;
  if result_status='verified_math_and_yard' and (p_consent or anonymous_opt_in) and (p_receipt->>'ticket_date')::date between current_date-90 and current_date then
    for candidate in select value from jsonb_array_elements(p_candidates) loop
      if candidate->>'source_type' is distinct from 'user_scale_ticket'
        or candidate->>'verification_tier' is distinct from 'verified_math_and_yard'
        or not exists(select 1 from jsonb_array_elements(facility.grade_mappings) g
            where g->>'grade_id'=candidate->>'grade_id' and g->>'material_id'=candidate->>'material_id'
              and nullif(g->>'approval_reference','') is not null)
        or not exists(select 1 from jsonb_array_elements(p_receipt->'lines') l
          where l->>'line_index'=candidate->>'line_index' and l->'issues'='[]'::jsonb
            and l->>'grade_id'=candidate->>'grade_id' and l->>'material_id'=candidate->>'material_id'
            and l->>'normalized_quantity'=candidate->>'quantity' and l->>'normalized_unit'=candidate->>'unit'
            and l->>'realized_unit_price'=candidate->>'realized_unit_price')
      then raise exception using errcode='22023',message='Observation does not match verified receipt and grade mapping.'; end if;
      -- Bounds are reviewed per material/unit; a missing/outside bound never
      -- blocks private bookkeeping, but cannot seed a price observation.
      if not exists(select 1 from public.ticket_material_price_bounds b where b.active and b.material_id=candidate->>'material_id' and b.unit=candidate->>'unit' and (candidate->>'realized_unit_price')::numeric between b.min_price and b.max_price) then continue;end if;
      if anonymous_opt_in then
        if candidate->>'unit'='lb' then eligible_lines:=eligible_lines+1; end if;
        continue;
      end if;
      insert into public.ticket_price_observations(ticket_id,line_index,material_id,grade_id,yard_id,source_group,region_county,ticket_date,quantity,unit,realized_unit_price)
      values(result_id,(candidate->>'line_index')::int,candidate->>'material_id',candidate->>'grade_id',facility.yard_id,facility.source_group,facility.region_county,(p_receipt->>'ticket_date')::date,(candidate->>'quantity')::numeric,candidate->>'unit',(candidate->>'realized_unit_price')::numeric);
    end loop;
    if anonymous_opt_in and eligible_lines>0 and eligible_lines=jsonb_array_length(p_receipt->'lines')
      and eligible_lines=(select count(distinct c->>'line_index') from jsonb_array_elements(p_candidates) c) then
      update public.ticket_ingestions set guest_stats_eligible=true where id=result_id;
    end if;
  end if;
  reward:=case when (p_receipt->>'ticket_date')::date<current_date-90 then 'backfill_bookkeeping_only' when result_status='verified_math_and_yard' and p_consent and exists(select 1 from public.ticket_price_observations where ticket_id=result_id) then 'pending_corroboration' else 'ineligible_review' end;
  return jsonb_build_object('ticket_id',result_id,'status',result_status,'near_duplicate',found_near,'reward_status',reward,'publication_consent',p_consent);
end $$;

-- No authenticated/public caller is authorized to corroborate a ticket. The operator
-- must independently verify the source evidence; math/OCR alone never promotes it.
create function public.ticket_confirm_settlement(p_ticket uuid,p_operator uuid,p_evidence_reference text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  t public.ticket_ingestions%rowtype;
  previous public.ticket_dry_run_reviews%rowtype;
  reward text;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then raise exception using errcode='42501',message='Server authorization required.'; end if;
  if not exists(select 1 from public.operators o where o.id=p_operator)
    or coalesce(length(trim(p_evidence_reference)),0) not between 1 and 500 then
    raise exception using errcode='42501',message='Independent operator evidence required.';
  end if;
  perform pg_advisory_xact_lock(hashtext('watchtower_ticket_review_v1'));
  select * into t from public.ticket_ingestions where id=p_ticket for update;
  if t.id is null or t.owner_id=p_operator or t.near_duplicate or t.status<>'verified_math_and_yard'
    or t.ticket_date not between current_date-90 and current_date or not t.publication_consent or not exists(select 1 from public.ticket_facility_links where yard_id=t.yard_id and active)
    or not exists(select 1 from public.ticket_price_observations where ticket_id=t.id)
    or exists(select 1 from public.ticket_price_observations p where p.ticket_id=t.id and not exists(select 1 from public.ticket_material_price_bounds b where b.active and b.material_id=p.material_id and b.unit=p.unit and p.realized_unit_price between b.min_price and b.max_price)) then
    raise exception using errcode='22023',message='Ticket cannot be corroborated.';
  end if;
  select * into previous from public.ticket_dry_run_reviews where ticket_id=t.id;
  if previous.ticket_id is not null then return jsonb_build_object('reward_status',previous.reward_status,'already_reviewed',true); end if;
  -- Conservative proposed caps: five per submitting user, twenty per yard per UTC week.
  reward:=case when
    (select count(*) from public.ticket_dry_run_reviews r join public.ticket_ingestions i on i.id=r.ticket_id
      where r.reward_status='eligible_dry_run' and i.owner_id=t.owner_id and r.reviewed_at>=date_trunc('week',now() at time zone 'UTC') at time zone 'UTC')>=5
    or (select count(*) from public.ticket_dry_run_reviews r join public.ticket_ingestions i on i.id=r.ticket_id
      where r.reward_status='eligible_dry_run' and i.yard_id=t.yard_id and r.reviewed_at>=date_trunc('week',now() at time zone 'UTC') at time zone 'UTC')>=20
    then 'ineligible_cap' else 'eligible_dry_run' end;
  update public.ticket_price_observations set verification_tier='independently_corroborated' where ticket_id=t.id;
  insert into public.ticket_dry_run_reviews(ticket_id,reviewed_by,evidence_reference,reward_status)
  values(t.id,p_operator,p_evidence_reference,reward);
  return jsonb_build_object('reward_status',reward,'already_reviewed',false);
end $$;

-- Clear only independently checked false near matches. Exact/private duplicates
-- and receipts with intrinsic arithmetic/grade issues remain ineligible.
create function public.ticket_clear_near_duplicate(p_ticket uuid,p_operator uuid,p_evidence_reference text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t public.ticket_ingestions%rowtype;f public.ticket_facility_links%rowtype;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' or not exists(select 1 from public.operators where id=p_operator)
    or coalesce(length(trim(p_evidence_reference)),0) not between 1 and 500 then raise exception using errcode='42501',message='Independent operator evidence required.';end if;
  perform pg_advisory_xact_lock(hashtext('watchtower_ticket_review_v1'));
  select * into t from public.ticket_ingestions where id=p_ticket for update;
  if t.id is null or t.owner_id=p_operator or t.private_copy_of is not null then raise exception using errcode='22023',message='Ticket cannot be cleared.';end if;
  if exists(select 1 from public.ticket_duplicate_overrides where ticket_id=t.id) then return jsonb_build_object('already_reviewed',true,'status',t.status);end if;
  select * into f from public.ticket_facility_links where yard_id=t.yard_id and active;
  if not t.near_duplicate or t.status<>'needs_review' or t.receipt->>'status' is distinct from 'verified_math_and_yard'
    or t.receipt->>'math_consistent' is distinct from 'true' or t.receipt->'reasons' is distinct from '[]'::jsonb
    or f.yard_id is null or f.source_group is distinct from t.receipt->>'source_group' or f.region_county is distinct from t.receipt->>'region_county'
    then raise exception using errcode='22023',message='Only false near matches of otherwise verified receipts can be cleared.';end if;
  insert into public.ticket_duplicate_overrides(ticket_id,operator_id,evidence_reference)values(t.id,p_operator,p_evidence_reference);
  update public.ticket_ingestions set near_duplicate=false,status='verified_math_and_yard' where id=t.id;
  if t.publication_consent and t.ticket_date between current_date-90 and current_date then
    insert into public.ticket_price_observations(ticket_id,line_index,material_id,grade_id,yard_id,source_group,region_county,ticket_date,quantity,unit,realized_unit_price)
    select t.id,(l->>'line_index')::int,l->>'material_id',l->>'grade_id',f.yard_id,f.source_group,f.region_county,t.ticket_date,
      (l->>'normalized_quantity')::numeric,l->>'normalized_unit',(l->>'realized_unit_price')::numeric
    from jsonb_array_elements(t.receipt->'lines') l
    join public.ticket_material_price_bounds b on b.active and b.material_id=l->>'material_id' and b.unit=l->>'normalized_unit' and (l->>'realized_unit_price')::numeric between b.min_price and b.max_price
    where l->'issues'='[]'::jsonb and exists(select 1 from jsonb_array_elements(f.grade_mappings) g where g->>'grade_id'=l->>'grade_id' and g->>'material_id'=l->>'material_id' and nullif(g->>'approval_reference','') is not null);
  end if;
  return jsonb_build_object('status','verified_math_and_yard','already_reviewed',false,'reward_status',case when exists(select 1 from public.ticket_price_observations where ticket_id=t.id) then 'pending_corroboration' else 'ineligible_review' end);
end $$;

create function public.ticket_region_benchmark(p_county text,p_material text,p_grade text,p_unit text,p_through date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare source_count int; contributor_count int; observations int; median_value numeric;dominance numeric;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then raise exception using errcode='42501',message='Server authorization required.'; end if;
  if p_through is null or p_through not between current_date-90 and current_date or p_unit not in ('lb','ea') then return jsonb_build_object('status','building_baseline'); end if;
  with eligible as (
    select p.*,t.owner_id from public.ticket_price_observations p join public.ticket_ingestions t on t.id=p.ticket_id
    join public.ticket_facility_links f on f.yard_id=p.yard_id and f.active and f.source_group=p.source_group and f.region_county=p.region_county
    join public.ticket_material_price_bounds b on b.active and b.material_id=p.material_id and b.unit=p.unit and p.realized_unit_price between b.min_price and b.max_price
    where p.verification_tier='independently_corroborated' and t.publication_consent and t.private_copy_of is null and t.status='verified_math_and_yard'
      and p.region_county=p_county and p.material_id=p_material and p.grade_id=p_grade and p.unit=p_unit
      and p.ticket_date between greatest(p_through-30,current_date-90) and p_through
  ), contributor_groups as (
    select source_group,owner_id,percentile_cont(.5) within group(order by realized_unit_price) as m,count(*) as n from eligible group by source_group,owner_id
  ), spread as (
    select count(*) as n,percentile_cont(.25) within group(order by m) as q1,percentile_cont(.75) within group(order by m) as q3 from contributor_groups
  ), trimmed as (
    select c.* from contributor_groups c cross join spread s where s.n<5 or c.m between s.q1-1.5*(s.q3-s.q1) and s.q3+1.5*(s.q3-s.q1)
  ), groups as (
    select source_group,percentile_cont(.5) within group(order by m) as m from trimmed group by source_group
  ), contributor_shares as (
    select owner_id,count(*) as votes,sum(n) as receipts from trimmed group by owner_id
  )
  select (select count(*) from groups),(select count(*) from contributor_shares),coalesce((select sum(n) from trimmed),0),
    (select percentile_cont(.5) within group(order by m)::numeric from groups),
    (select greatest(max(votes)::numeric/nullif(sum(votes),0),max(receipts)::numeric/nullif(sum(receipts),0)) from contributor_shares)
  into source_count,contributor_count,observations,median_value,dominance;
  if source_count<3 or contributor_count<3 or median_value is null or dominance>.5 then return jsonb_build_object('status','building_baseline'); end if;
  return jsonb_build_object('status','available','median',round(median_value,8)::text,'independent_sources',source_count,
    'independent_contributors',contributor_count,'observation_count',observations,'from',p_through-30,'through',p_through);
end $$;

create function public.ticket_export_owner(p_owner uuid,p_ids uuid[],p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then raise exception using errcode='42501',message='Server authorization required.'; end if;
  if p_owner is null or (p_ids is null and (p_from is null or p_to is null or p_to<p_from or p_to-p_from>366))
    or (p_ids is not null and (cardinality(p_ids)<1 or cardinality(p_ids)>30)) then
    raise exception using errcode='22023',message='Invalid owner/date range.';
  end if;
  select jsonb_agg(jsonb_build_object('ticket_id',t.id,'receipt',t.receipt,'status',t.status) order by t.ticket_date,t.id) into result
  from (select id,receipt,status,ticket_date from public.ticket_ingestions
    where owner_id=p_owner and ((p_ids is not null and id=any(p_ids)) or (p_ids is null and ticket_date between p_from and p_to))
    order by ticket_date,id limit 1001) t;
  if jsonb_array_length(coalesce(result,'[]'::jsonb))>1000 then raise exception using errcode='22023',message='Split the export into smaller date ranges.'; end if;
  return coalesce(result,'[]'::jsonb);
end $$;

revoke execute on function public.ticket_resolve_facility(text,text,text,text),public.ticket_document_seen(uuid,text),public.ticket_read_price_bounds(),public.ticket_clear_near_duplicate(uuid,uuid,text),
  public.ticket_record_ingestion(uuid,jsonb,jsonb,jsonb,boolean,text),public.ticket_confirm_settlement(uuid,uuid,text),
  public.ticket_region_benchmark(text,text,text,text,date),public.ticket_export_owner(uuid,uuid[],date,date)
  from public,anon,authenticated,service_role;
grant execute on function public.ticket_resolve_facility(text,text,text,text),public.ticket_document_seen(uuid,text),public.ticket_read_price_bounds(),public.ticket_clear_near_duplicate(uuid,uuid,text),
  public.ticket_record_ingestion(uuid,jsonb,jsonb,jsonb,boolean,text),public.ticket_confirm_settlement(uuid,uuid,text),
  public.ticket_region_benchmark(text,text,text,text,date),public.ticket_export_owner(uuid,uuid[],date,date) to service_role;
commit;
