begin;

create table public.buyer_public_catalog_snapshots (
  source_id text not null,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  effective_on date,
  first_observed_at timestamptz not null,
  source_timestamp text,
  facility text not null,
  source_url text not null,
  approval_reference text not null,
  rows jsonb not null check (jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) between 1 and 500),
  primary key (source_id, content_hash)
);
create table public.buyer_public_catalog_state (
  source_id text primary key check (source_id in ('boardsort','rockaway','cmc-orlando','cmc-jacksonville','cmc-gainesville')),
  facility text not null,
  url text not null,
  approval_reference text not null,
  observed_at timestamptz not null,
  status text not null check (status in ('available','quote_required','unavailable','layout_changed')),
  content_hash text,
  foreign key (source_id, content_hash) references public.buyer_public_catalog_snapshots(source_id, content_hash)
);
create table public.buyer_public_catalog_changes (
  source_id text not null references public.buyer_public_catalog_state(source_id),
  observed_at timestamptz not null,
  status text not null,
  old_hash text,
  new_hash text,
  added integer not null,
  removed integer not null,
  changed integer not null,
  primary key (source_id, observed_at)
);

alter table public.buyer_public_catalog_state enable row level security;
alter table public.buyer_public_catalog_snapshots enable row level security;
alter table public.buyer_public_catalog_changes enable row level security;
revoke all on public.buyer_public_catalog_state, public.buyer_public_catalog_snapshots, public.buyer_public_catalog_changes
  from public, anon, authenticated, service_role;
grant select on public.buyer_public_catalog_state, public.buyer_public_catalog_snapshots, public.buyer_public_catalog_changes to service_role;

create function public.record_buyer_public_catalog(p_report jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  previous public.buyer_public_catalog_state%rowtype;
  source text := p_report->>'sourceId';
  report_status text := p_report->>'status';
  observed timestamptz := (p_report->>'observedAt')::timestamptz;
  revision text := p_report->>'contentHash';
  rows jsonb := p_report->'rows';
  old_rows jsonb;
  added integer := 0;
  removed integer := 0;
  changed integer := 0;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Server authorization required.';
  end if;
  if source is null or report_status is null or observed is null or observed > now() + interval '5 minutes'
    or coalesce(length(p_report->>'approval'),0) not between 1 and 500
    or (report_status in ('available','quote_required') and revision is null)
    or (revision is not null and (jsonb_typeof(rows) is distinct from 'array'
      or exists (select 1 from jsonb_array_elements(rows) r where coalesce(r->>'key','') !~ '^[0-9a-f]{64}$'))) then
    raise exception using errcode = '22023', message = 'Invalid catalog observation.';
  end if;
  -- Serialize observations per source, including the first import.
  perform pg_advisory_xact_lock(hashtextextended('buyer_public_catalog:' || source, 0));
  select * into previous from public.buyer_public_catalog_state where source_id = source;
  if previous.observed_at >= observed then return jsonb_build_object('status','already_observed'); end if;
  if revision is not null then
    insert into public.buyer_public_catalog_snapshots (source_id,content_hash,effective_on,first_observed_at,source_timestamp,facility,source_url,approval_reference,rows)
      values (source,revision,(p_report->>'effectiveOn')::date,observed,p_report->>'sourceTimestamp',
        p_report->>'facility',p_report->>'url',p_report->>'approval',rows)
      on conflict (source_id,content_hash) do nothing;
    select s.rows into old_rows from public.buyer_public_catalog_snapshots s
      where s.source_id = source and content_hash = previous.content_hash;
    if revision is distinct from previous.content_hash then
      select count(*) filter (where prior is null), count(*) filter (where newer is null),
        count(*) filter (where prior is not null and newer is not null
          and (prior - 'sourceTimestamp') is distinct from (newer - 'sourceTimestamp'))
      into added, removed, changed
      from jsonb_array_elements(coalesce(old_rows,'[]'::jsonb)) a(prior)
      full join jsonb_array_elements(rows) b(newer) on prior->>'key' = newer->>'key';
    end if;
  else
    revision := previous.content_hash;
  end if;
  insert into public.buyer_public_catalog_state values
    (source,p_report->>'facility',p_report->>'url',p_report->>'approval',observed,report_status,revision)
    on conflict (source_id) do update set observed_at = excluded.observed_at, status = excluded.status,
      approval_reference = excluded.approval_reference, content_hash = excluded.content_hash;
  if previous.status is distinct from report_status or previous.content_hash is distinct from revision then
    insert into public.buyer_public_catalog_changes values (source,observed,report_status,previous.content_hash,revision,added,removed,changed);
  end if;
  return jsonb_build_object('status',report_status,'added',added,'removed',removed,'changed',changed,
    'rowCount',coalesce(jsonb_array_length(rows),0));
end $$;
revoke execute on function public.record_buyer_public_catalog(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.record_buyer_public_catalog(jsonb) to service_role;

create function public.current_buyer_public_catalog()
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('sourceId',s.source_id,'observedAt',s.observed_at,
    'approval',s.approval_reference,'effectiveOn',v.effective_on,'rows',v.rows)),'[]'::jsonb)
  from public.buyer_public_catalog_state s join public.buyer_public_catalog_snapshots v using (source_id,content_hash)
  where s.status = 'available' and s.observed_at >= now() - interval '36 hours'
    and v.effective_on >= (now() at time zone 'UTC')::date - 7;
$$;
revoke execute on function public.current_buyer_public_catalog() from public, anon, authenticated, service_role;
grant execute on function public.current_buyer_public_catalog() to service_role;

create function public.resident_public_collection_view(projection jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select (projection - array['estimatedHighRecoverableUsd','advisoryEstimateHighUsd','estimatePolicy','stagedSnapshot','routing'])
    || case when jsonb_typeof(projection->'routing') = 'object' then jsonb_build_object('routing',jsonb_build_object(
      'status',projection#>'{routing,status}','action',projection#>'{routing,action}')) else '{}'::jsonb end
    || jsonb_build_object('items',coalesce((select jsonb_agg(
       (item - array['advisoryEstimateLowUsd','advisoryEstimateHighUsd','estimatedValueLow','estimatedValueHigh'])
       || jsonb_build_object('identification',case when jsonb_typeof(item->'identification') = 'object' then
         ((item->'identification') - array['indicativeValuation','approvedAcquisition']) ||
         case when item#>>'{identification,indicativeValuation,kind}' = 'indicative_market' then
           jsonb_build_object('indicativeValuation',jsonb_build_object('kind','indicative_market',
             'residentLowUsd',item#>'{identification,indicativeValuation,residentLowUsd}',
             'residentHighUsd',item#>'{identification,indicativeValuation,residentHighUsd}',
             'expiresAt',item#>'{identification,indicativeValuation,expiresAt}')) else '{}'::jsonb end else null end)
       order by ord) from jsonb_array_elements(projection->'items') with ordinality as j(item,ord)), '[]'::jsonb));
$$;
revoke execute on function public.resident_public_collection_view(jsonb) from public, anon, authenticated, service_role;

-- Cover legacy get/remove/start RPCs that delegate to the base projection.
alter function public.resident_collection_projection(uuid) rename to resident_collection_projection_internal;
revoke execute on function public.resident_collection_projection_internal(uuid) from public, anon, authenticated, service_role;
create function public.resident_collection_projection(p_collection_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.resident_public_collection_view(public.resident_collection_projection_internal(p_collection_id));
$$;
revoke execute on function public.resident_collection_projection(uuid) from public, anon, authenticated, service_role;
grant execute on function public.resident_collection_projection(uuid) to service_role;

-- Ownership checks stay in the canonical release projection.
alter function public.resident_collection_release_projection(uuid) rename to resident_collection_release_projection_internal;
revoke execute on function public.resident_collection_release_projection_internal(uuid) from public, anon, authenticated, service_role;
create function public.resident_collection_release_projection(p_collection_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.resident_public_collection_view(public.resident_collection_release_projection_internal(p_collection_id));
$$;
revoke execute on function public.resident_collection_release_projection(uuid) from public, anon, authenticated, service_role;
grant execute on function public.resident_collection_release_projection(uuid) to authenticated, service_role;

-- Raw table access previously included gross estimates and a stored staging snapshot.
revoke select on public.scan_collections, public.scan_collection_items from public, anon, authenticated;
revoke select (estimated_high_recoverable_usd,estimate_policy,staged_snapshot) on public.scan_collections from public, anon, authenticated;
revoke select (estimated_value_low,estimated_value_high) on public.scan_collection_items from public, anon, authenticated;
grant select (id,resident_id,resident_user_id,status,version,staged_scan_id,item_count,estimated_resident_dollars,
  estimated_wtwr,created_at,updated_at,staged_at,abandoned_at) on public.scan_collections to authenticated;
grant select (id,collection_id,client_item_id,status,captured_at,analysis_id,summary,normalized_materials,
  estimated_resident_dollars,estimated_wtwr,confidence,review_state,evidence_id,evidence_status,created_at)
  on public.scan_collection_items to authenticated;

notify pgrst, 'reload schema';
commit;
