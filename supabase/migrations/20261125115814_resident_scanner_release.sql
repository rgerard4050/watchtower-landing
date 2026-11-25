-- STAGING ONLY (mxfpeayghriqoctjzqlz). Requires the canonical Slice 1 lifecycle.
-- The caller must independently verify the target project. No historical backfill.
begin;

do $$
declare role_name text; relation_name text;
begin
  if to_regprocedure('public.resident_collection_lock(uuid,bigint,uuid,uuid,text,boolean)') is null
    or to_regclass('public.scan_capture_analyses') is null
    or to_regclass('public.material_events') is null then
    raise exception 'Canonical Slice 1 schema is required for scanner release.';
  end if;
  foreach role_name in array array['anon', 'authenticated'] loop
    foreach relation_name in array array['public.scans', 'public.scan_collections',
        'public.scan_collection_items', 'public.scan_capture_analyses'] loop
      if has_any_column_privilege(role_name, relation_name, 'INSERT,UPDATE')
        or has_table_privilege(role_name, relation_name, 'DELETE,TRUNCATE') then
        raise exception 'Unexpected browser write grant on % for %.', relation_name, role_name;
      end if;
    end loop;
  end loop;
end $$;

create table public.scan_offer_estimates_private (
  scan_id uuid primary key references public.scans(id) on delete restrict,
  estimated_total_high_usd numeric not null check (estimated_total_high_usd >= 0),
  resident_offer_usd numeric generated always as (round(estimated_total_high_usd * 0.30, 2)) stored,
  driver_offer_usd numeric generated always as (round(estimated_total_high_usd * 0.10, 2)) stored,
  watchtower_share_usd numeric generated always as (
    estimated_total_high_usd - round(estimated_total_high_usd * 0.30, 2)
      - round(estimated_total_high_usd * 0.10, 2)
  ) stored,
  created_at timestamptz not null default now()
);
alter table public.scan_offer_estimates_private enable row level security;
revoke all on public.scan_offer_estimates_private from public, anon, authenticated, service_role;
grant select on public.scan_offer_estimates_private to service_role;

-- Only bound, accepted and attached evidence contributes to a new estimate.
create function public.resident_collection_release_gross(p_collection_id uuid)
returns numeric language sql stable set search_path = '' as $$
  select coalesce(sum(i.estimated_value_high), 0)
  from public.scan_collection_items i
  join public.scan_collections c on c.id = i.collection_id
  join public.scan_capture_analyses a on a.capture_id = i.client_item_id
    and a.resident_user_id = c.resident_user_id and a.status = 'ANALYZED'
    and a.analysis->>'analysisId' = i.analysis_id::text
    and a.analysis->>'residentUserId' = c.resident_user_id::text
    and a.analysis->>'imageSha256' ~ '^[0-9a-f]{64}$'
  where i.collection_id = p_collection_id
    and i.status = 'accepted' and i.evidence_status = 'attached';
$$;

create function public.resident_collection_release_projection(p_collection_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c public.scan_collections%rowtype; projection jsonb; offer numeric;
begin
  select * into c from public.scan_collections where id = p_collection_id;
  if not found or (coalesce(auth.jwt()->>'role', '') <> 'service_role'
    and (auth.uid() is distinct from c.resident_user_id
      or coalesce((auth.jwt()->>'is_anonymous')::boolean, false))) then
    raise exception using errcode = '42501', message = 'Collection not authorized.';
  end if;
  projection := public.resident_collection_projection(c.id);
  if c.status = 'STAGED_LOCKED' then
    select resident_offer_usd into offer from public.scan_offer_estimates_private where scan_id = c.staged_scan_id;
  else
    offer := round(public.resident_collection_release_gross(c.id) * 0.30, 2);
  end if;
  return (projection - array['advisoryEstimateHighUsd','estimatedHighRecoverableUsd','estimatePolicy'])
    || jsonb_build_object(
      'estimatedResidentDollars', coalesce(offer, 0),
      'meetsMinimumOffer', coalesce(offer >= 40, false),
      'fundingReady', false,
      'items', coalesce((select jsonb_agg(item - array['advisoryEstimateLowUsd','advisoryEstimateHighUsd'])
        from jsonb_array_elements(projection->'items') item), '[]'::jsonb)
    );
end $$;

create function public.resident_collection_open_release(p_start_new boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare resident_id uuid; collection_id uuid;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception using errcode = '42501', message = 'Resident sign-in required.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':resident_collection', 0));
  select r.id into resident_id from public.residents r where r.user_id = auth.uid() and r.account_status = 'active';
  if not found then raise exception using errcode = '42501', message = 'Active Resident context required.'; end if;
  if p_start_new is not true then
    select c.id into collection_id from public.scan_collections c
    where c.resident_user_id = auth.uid() and c.status in ('DRAFT','READY_TO_STAGE','STAGED_LOCKED')
    order by (c.status <> 'STAGED_LOCKED') desc, c.created_at desc, c.id desc limit 1;
  end if;
  if collection_id is null then
    -- Use the same partial unique index as the canonical editable collection path.
    insert into public.scan_collections(resident_id, resident_user_id, status)
    values (resident_id, auth.uid(), 'DRAFT')
    on conflict (resident_user_id) where status in ('DRAFT','READY_TO_STAGE') do nothing
    returning id into collection_id;
    if collection_id is null then
      select c.id into strict collection_id from public.scan_collections c
      where c.resident_user_id = auth.uid() and c.status in ('DRAFT','READY_TO_STAGE');
    end if;
  end if;
  return public.resident_collection_release_projection(collection_id);
end $$;

create function public.resident_collection_commit_item_release(
  p_resident_user_id uuid, p_collection_id uuid, p_capture_id uuid, p_expected_version bigint, p_analysis jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.scan_collections%rowtype; v_existing public.scan_collection_items%rowtype;
  v_analysis_id uuid; v_hash text; v_path text;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'Server boundary required.';
  end if;
  select * into c from public.scan_collections where id = p_collection_id for update;
  if not found or c.resident_user_id is distinct from p_resident_user_id
    or not exists (select 1 from public.residents r where r.id = c.resident_id
      and r.user_id = p_resident_user_id and r.account_status = 'active') then
    raise exception using errcode = '42501', message = 'Collection not authorized.';
  end if;
  v_analysis_id := (p_analysis->>'analysisId')::uuid;
  v_hash := p_analysis->>'imageSha256';
  if v_analysis_id is null or v_hash is null or v_hash !~ '^[0-9a-f]{64}$'
    or p_analysis->>'residentUserId' is distinct from p_resident_user_id::text
    or p_analysis->>'captureId' is distinct from p_capture_id::text
    or p_analysis->>'mediaType' is distinct from 'image/jpeg'
    or (p_analysis->>'containsRecyclableMaterial')::boolean is not true
    or coalesce((p_analysis->>'estimatedValueHigh')::numeric, 0) <= 0 then
    raise exception using errcode = '22023', message = 'Invalid bound material evidence.';
  end if;
  v_path := p_resident_user_id || '/' || c.id || '/' || p_capture_id || '/' || v_analysis_id || '.jpg';
  if not exists (select 1 from storage.objects where bucket_id = 'collection-evidence' and name = v_path) then
    raise exception using errcode = '22023', message = 'Collection evidence has not been stored.';
  end if;
  select * into v_existing from public.scan_collection_items
  where collection_id = c.id and client_item_id = p_capture_id;
  if found then
    if v_existing.analysis_id is distinct from v_analysis_id or v_existing.status <> 'accepted'
      or v_existing.evidence_status <> 'attached' then
      raise exception using errcode = '55000', message = 'Capture was already used with different evidence.';
    end if;
    return public.resident_collection_release_projection(c.id);
  end if;
  insert into public.scan_capture_analyses(capture_id, resident_user_id, status, analysis, lease_expires_at, completed_at)
  values (p_capture_id, p_resident_user_id, 'ANALYZED', p_analysis, now(), now())
  on conflict (capture_id) do nothing;
  if not found then
    raise exception using errcode = '55000', message = 'Capture already has a canonical analysis. Retake the photo.';
  end if;
  perform public.resident_collection_add_item(
    p_resident_user_id, c.id, p_capture_id, p_capture_id, v_analysis_id, p_expected_version,
    v_analysis_id, p_analysis->>'model', p_analysis->>'summary', p_analysis->'itemsSeen',
    (p_analysis->>'estimatedValueLow')::numeric, (p_analysis->>'estimatedValueHigh')::numeric,
    (p_analysis->>'confidence')::numeric);
  perform public.resident_collection_attach_evidence(p_resident_user_id, c.id, p_capture_id, v_analysis_id);
  return public.resident_collection_release_projection(c.id);
end $$;

create function public.resident_collection_lock_release(
  p_collection_id uuid, p_expected_version bigint, p_idempotency_key uuid, p_capture_id uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.scan_collections%rowtype; path text; gross numeric; locked jsonb;
begin
  select * into c from public.scan_collections where id = p_collection_id for update;
  if auth.uid() is null or not found or auth.uid() is distinct from c.resident_user_id
    or coalesce((auth.jwt()->>'is_anonymous')::boolean, false)
    or not exists (select 1 from public.residents r where r.id = c.resident_id and r.account_status = 'active') then
    raise exception using errcode = '42501', message = 'Collection not authorized.';
  end if;
  if p_idempotency_key is null or p_capture_id is null then
    raise exception using errcode = '22023', message = 'Confirmation and final staging evidence are required.';
  end if;
  if c.status = 'STAGED_LOCKED' and c.stage_idempotency_key = p_idempotency_key then
    if c.final_staging_capture_id is distinct from p_capture_id then
      raise exception using errcode = '55000', message = 'Lock retry must use the original staging capture.';
    end if;
    return public.resident_collection_release_projection(c.id);
  end if;
  if c.version is distinct from p_expected_version then
    raise exception using errcode = '40001', message = 'Collection version conflict.';
  end if;
  gross := public.resident_collection_release_gross(c.id);
  if round(gross * 0.30, 2) < 40 then
    raise exception using errcode = '22023', message = 'Estimated Resident offer must reach $40.00.';
  end if;
  path := auth.uid() || '/' || c.id || '/staging/' || p_capture_id || '.jpg';
  if not exists (select 1 from storage.objects where bucket_id = 'collection-evidence' and name = path) then
    raise exception using errcode = '22023', message = 'Final staging evidence has not been stored.';
  end if;
  locked := public.resident_collection_lock(c.id, p_expected_version, p_idempotency_key, p_capture_id, path, true);
  insert into public.scan_offer_estimates_private(scan_id, estimated_total_high_usd)
  values ((locked->>'scanId')::uuid, gross);
  update public.material_events
  set routing_status = 'ROUTED', routing_action = 'OPERATOR_REVIEW',
      routing_reason = 'Operator review and verified funding are required.',
      routing_policy = public.resident_collection_routing_policy(c.id), routed_at = now()
  where collection_id = c.id and routing_status = 'PENDING';
  return public.resident_collection_release_projection(c.id);
end $$;

-- Gate the actual write, including attempts through the existing pickup RPC.
-- The isolated staging schema has no authoritative funding ledger.
create function public.require_funded_resident_collection_pickup()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.bounty_status = 'open' and old.bounty_status is distinct from 'open'
    and exists (select 1 from public.scan_collections where staged_scan_id = new.id) then
    if not exists (select 1 from public.scan_offer_estimates_private
      where scan_id = new.id and resident_offer_usd >= 40) then
      raise exception using errcode = '22023', message = 'Estimated Resident offer must reach $40.00.';
    end if;
    raise exception using errcode = '55000', message = 'Verified funding is required before bounty publication.';
  end if;
  return new;
end $$;
create trigger require_funded_resident_collection_pickup before update of bounty_status on public.scans
for each row execute function public.require_funded_resident_collection_pickup();

revoke execute on function public.resident_collection_lock(uuid,bigint,uuid,uuid,text,boolean) from authenticated;
revoke all on function public.resident_collection_release_gross(uuid),
  public.resident_collection_release_projection(uuid), public.resident_collection_open_release(boolean),
  public.resident_collection_commit_item_release(uuid,uuid,uuid,bigint,jsonb),
  public.resident_collection_lock_release(uuid,bigint,uuid,uuid),
  public.require_funded_resident_collection_pickup() from public, anon, authenticated, service_role;
grant execute on function public.resident_collection_release_projection(uuid),
  public.resident_collection_open_release(boolean),
  public.resident_collection_lock_release(uuid,bigint,uuid,uuid) to authenticated;
grant execute on function public.resident_collection_commit_item_release(uuid,uuid,uuid,bigint,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
