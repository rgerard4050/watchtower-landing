-- Requires 20261125115814 and 20261126201801. Apply only to the reviewed target.
begin;

do $$
begin
  if to_regprocedure('public.resident_collection_history()') is null
    or to_regprocedure('public.resident_collection_commit_item_release(uuid,uuid,uuid,bigint,jsonb)') is null
    or to_regclass('public.scan_offer_estimates_private') is null then
    raise exception 'Canonical scanner release and Resident history are required.';
  end if;
  if has_any_column_privilege('authenticated','public.scan_collection_items','INSERT,UPDATE')
    or has_any_column_privilege('anon','public.scan_collection_items','INSERT,UPDATE') then
    raise exception 'Browser inventory writes must be revoked first.';
  end if;
end $$;

alter table public.scan_collection_items
  alter column estimated_value_low drop not null,
  alter column estimated_value_high drop not null,
  alter column estimated_resident_dollars drop not null,
  add constraint scan_collection_items_both_estimates_known check (
    (estimated_value_low is null) = (estimated_value_high is null)
  ),
  add constraint scan_collection_items_unvalued_resident_amount check (
    estimated_value_high is not null or estimated_resident_dollars is null
  );

create function public.resident_unvalued_assets_enabled()
returns boolean language sql stable set search_path = '' as $$
  select true;
$$;
revoke all on function public.resident_unvalued_assets_enabled() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.resident_collection_add_item(p_resident_user_id uuid, p_collection_id uuid, p_item_id uuid, p_client_item_id uuid, p_evidence_id uuid, p_expected_version bigint, p_analysis_id uuid, p_analysis_model text, p_summary text, p_materials jsonb, p_estimated_low numeric, p_estimated_high numeric, p_confidence numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_collection public.scan_collections%rowtype;
  v_item public.scan_collection_items%rowtype;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'Server boundary required.';
  end if;
  select * into v_collection
  from public.scan_collections
  where id = p_collection_id
  for update;
  if not found or v_collection.resident_user_id <> p_resident_user_id then
    raise exception using errcode = '42501', message = 'Collection not authorized.';
  end if;
  select * into v_item
  from public.scan_collection_items
  where collection_id = p_collection_id and client_item_id = p_client_item_id;
  if found then return public.resident_collection_projection(p_collection_id); end if;
  if v_collection.status not in ('DRAFT', 'READY_TO_STAGE') then
    raise exception using errcode = '55000', message = 'Collection is locked and immutable.';
  end if;
  if v_collection.version <> p_expected_version then
    raise exception using errcode = '40001', message = 'Collection version conflict.';
  end if;
  if not exists (
    select 1 from public.scan_capture_analyses a
    where a.capture_id = p_client_item_id
      and a.resident_user_id = p_resident_user_id
      and a.status = 'ANALYZED'
      and a.analysis->>'analysisId' = p_analysis_id::text
  ) then
    raise exception using errcode = '22023', message = 'Canonical capture analysis not found.';
  end if;
  if jsonb_typeof(p_materials) <> 'array' or (p_estimated_high is not null and jsonb_array_length(p_materials) = 0)
    or p_estimated_low < 0 or p_estimated_high < p_estimated_low then
    raise exception using errcode = '22023', message = 'Invalid advisory analysis.';
  end if;

  insert into public.scan_collection_items(
    id, collection_id, client_item_id, analysis_id, analysis_model, summary,
    normalized_materials, estimated_value_low, estimated_value_high,
    estimated_resident_dollars, estimated_wtwr, confidence,
    evidence_id, evidence_object_path
  ) values (
    p_item_id, p_collection_id, p_client_item_id, p_analysis_id,
    p_analysis_model, left(p_summary, 2000), p_materials,
    p_estimated_low, p_estimated_high, case when p_estimated_high is null then null else 0 end, 0, p_confidence,
    p_evidence_id,
    p_resident_user_id::text || '/' || p_collection_id::text || '/'
      || p_item_id::text || '/' || p_evidence_id::text || '.jpg'
  );
  insert into public.collection_evidence_events(
    evidence_id, collection_item_id, event_type, actor_user_id, actor_context
  ) values (
    p_evidence_id, p_item_id, 'created', p_resident_user_id, 'personal_resident'
  );
  update public.scan_collections
  set version = version + 1
  where id = p_collection_id;
  perform public.recompute_resident_collection(p_collection_id);
  return public.resident_collection_projection(p_collection_id);
end $function$;

create function public.resident_collection_prepare_asset(
  p_resident_user_id uuid, p_collection_id uuid, p_capture_id uuid,
  p_expected_version bigint, p_analysis_id uuid, p_image_hash text
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.scan_collections%rowtype;
  item public.scan_collection_items%rowtype;
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then
    raise exception using errcode = '42501', message = 'Server boundary required.';
  end if;
  if not public.resident_unvalued_assets_enabled() then
    raise exception using errcode = '55000', message = 'Unvalued asset recording is unavailable.';
  end if;
  if p_capture_id is null or p_analysis_id is null or p_expected_version is null or p_expected_version < 0
    or p_image_hash is null or p_image_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'Invalid asset evidence.';
  end if;
  select * into c from public.scan_collections where id = p_collection_id;
  if not found or c.resident_user_id is distinct from p_resident_user_id
    or not exists (select 1 from public.residents r where r.id = c.resident_id
      and r.user_id = p_resident_user_id and r.account_status = 'active') then
    raise exception using errcode = '42501', message = 'Collection not authorized.';
  end if;
  select * into item from public.scan_collection_items
    where collection_id = c.id and client_item_id = p_capture_id;
  if found then
    if item.analysis_id is distinct from p_analysis_id or item.status <> 'accepted'
      or item.evidence_status <> 'attached' then
      raise exception using errcode = '55000', message = 'Capture already used with different evidence.';
    end if;
    return jsonb_build_object('alreadySaved', true);
  end if;
  if c.status not in ('DRAFT','READY_TO_STAGE') then
    raise exception using errcode = '55000', message = 'Collection is locked and immutable.';
  end if;
  if c.version <> p_expected_version then
    raise exception using errcode = '40001', message = 'Collection version conflict.';
  end if;
  if exists (
    select 1 from public.scan_collection_items i
    join public.scan_capture_analyses a on a.capture_id = i.client_item_id
      and a.resident_user_id = c.resident_user_id and a.analysis->>'analysisId' = i.analysis_id::text
    where i.collection_id = c.id and i.status = 'accepted'
      and (a.analysis->>'imageSha256' = p_image_hash or a.analysis->>'additionalImageSha256' = p_image_hash)
  ) then
    raise exception using errcode = '23505', message = 'This photo already belongs to an asset in the collection.';
  end if;
  return jsonb_build_object('alreadySaved', false);
end $$;
revoke all on function public.resident_collection_prepare_asset(uuid,uuid,uuid,bigint,uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function public.resident_collection_prepare_asset(uuid,uuid,uuid,bigint,uuid,text) to service_role;

create or replace function public.resident_collection_commit_item_release(
  p_resident_user_id uuid, p_collection_id uuid, p_capture_id uuid, p_expected_version bigint, p_analysis jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.scan_collections%rowtype;
  saved public.scan_collection_items%rowtype;
  analysis_id uuid;
  image_hash text;
  supplemental_hash text;
  path text;
  supplemental_path text;
  value_low numeric;
  value_high numeric;
  unvalued boolean;
  canonical_analysis jsonb;
  check_result jsonb;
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
  analysis_id := (p_analysis->>'analysisId')::uuid;
  image_hash := p_analysis->>'imageSha256';
  supplemental_hash := p_analysis->>'additionalImageSha256';
  unvalued := p_analysis->>'valuationStatus' = 'unavailable';
  value_low := (p_analysis->>'estimatedValueLow')::numeric;
  value_high := (p_analysis->>'estimatedValueHigh')::numeric;
  if analysis_id is null or image_hash is null or image_hash !~ '^[0-9a-f]{64}$'
    or p_analysis->>'residentUserId' is distinct from p_resident_user_id::text
    or p_analysis->>'captureId' is distinct from p_capture_id::text
    or p_analysis->>'mediaType' is distinct from 'image/jpeg'
    or length(trim(coalesce(p_analysis->>'summary',''))) = 0
    or jsonb_typeof(p_analysis->'itemsSeen') is distinct from 'array'
    or (supplemental_hash is not null and (supplemental_hash !~ '^[0-9a-f]{64}$' or supplemental_hash = image_hash)) then
    raise exception using errcode = '22023', message = 'Invalid bound material evidence.';
  end if;
  if unvalued then
    if p_analysis->'identification'->'recoverableObject' is distinct from 'true'::jsonb
      or value_low is not null or value_high is not null then
      raise exception using errcode = '22023', message = 'An unvalued asset requires identification and null amounts.';
    end if;
    check_result := public.resident_collection_prepare_asset(
      p_resident_user_id, c.id, p_capture_id, p_expected_version, analysis_id, image_hash);
    if (check_result->>'alreadySaved')::boolean then
      return public.resident_collection_release_projection(c.id);
    end if;
    if supplemental_hash is not null then
      perform public.resident_collection_prepare_asset(
        p_resident_user_id, c.id, p_capture_id, p_expected_version, analysis_id, supplemental_hash);
    end if;
  else
    -- The existing trusted priced writer remains compatible with pre-migration
    -- deployments. Explicit unvalued writes never fall through to priced writes.
    if coalesce(p_analysis->>'valuationStatus','approved') <> 'approved'
      or (p_analysis->>'containsRecyclableMaterial')::boolean is not true
      or jsonb_array_length(p_analysis->'itemsSeen') = 0
      or coalesce(value_high, 0) <= 0 or value_low is null
      or value_high in ('NaN'::numeric, 'Infinity'::numeric)
      or value_low in ('NaN'::numeric, 'Infinity'::numeric)
      or value_low < 0 or value_high < value_low then
      raise exception using errcode = '22023', message = 'Invalid approved valuation evidence.';
    end if;
    select * into saved from public.scan_collection_items where collection_id = c.id and client_item_id = p_capture_id;
    if found then
      if saved.analysis_id is distinct from analysis_id or saved.status <> 'accepted'
        or saved.evidence_status <> 'attached' then
        raise exception using errcode = '55000', message = 'Capture already used with different evidence.';
      end if;
      return public.resident_collection_release_projection(c.id);
    end if;
  end if;

  path := p_resident_user_id || '/' || c.id || '/' || p_capture_id || '/' || analysis_id || '.jpg';
  if supplemental_hash is not null then
    supplemental_path := p_resident_user_id || '/' || c.id || '/' || p_capture_id || '/' || analysis_id || '-additional.jpg';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'collection-evidence' and name = path)
    or (supplemental_path is not null and not exists (
      select 1 from storage.objects where bucket_id = 'collection-evidence' and name = supplemental_path
    )) then
    raise exception using errcode = '22023', message = 'Collection evidence has not been stored.';
  end if;

  canonical_analysis := (p_analysis - 'additionalEvidenceObjectPath') || jsonb_build_object(
    'valuationStatus', case when unvalued then 'unavailable' else 'approved' end,
    'additionalEvidenceObjectPath', supplemental_path
  );
  insert into public.scan_capture_analyses(capture_id, resident_user_id, status, analysis, lease_expires_at, completed_at)
  values (p_capture_id, p_resident_user_id, 'ANALYZED', canonical_analysis, now(), now())
  on conflict (capture_id) do nothing;
  if not found then
    raise exception using errcode = '55000', message = 'Capture already has a canonical analysis. Retake the photo.';
  end if;
  perform public.resident_collection_add_item(
    p_resident_user_id, c.id, p_capture_id, p_capture_id, analysis_id, p_expected_version,
    analysis_id, p_analysis->>'model', p_analysis->>'summary', p_analysis->'itemsSeen',
    value_low, value_high, (p_analysis->'identification'->>'confidence')::numeric);
  perform public.resident_collection_attach_evidence(p_resident_user_id, c.id, p_capture_id, analysis_id);
  return public.resident_collection_release_projection(c.id);
end $$;
revoke all on function public.resident_collection_commit_item_release(uuid,uuid,uuid,bigint,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.resident_collection_commit_item_release(uuid,uuid,uuid,bigint,jsonb) to service_role;

create or replace function public.resident_collection_release_projection(p_collection_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.scan_collections%rowtype;
  projection jsonb;
  offer numeric;
  gross numeric;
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
    gross := public.resident_collection_release_gross(c.id);
    offer := case when c.item_count = 0 or gross > 0 then round(gross * 0.30, 2) end;
  end if;
  return (projection - array['advisoryEstimateHighUsd','estimatedHighRecoverableUsd','estimatePolicy'])
    || jsonb_build_object(
      'estimatedResidentDollars', offer,
      'meetsMinimumOffer', coalesce(offer >= 40, false),
      'acceptsUnvaluedAssets', public.resident_unvalued_assets_enabled(),
      'fundingReady', false,
      'items', coalesce((
        select jsonb_agg((j.item - array['advisoryEstimateLowUsd','advisoryEstimateHighUsd'])
          || jsonb_build_object(
            'valuationStatus', case when offer is null or i.estimated_value_high is null then 'unavailable'
              when a.analysis->>'valuationStatus' = 'approved' then 'approved' else 'historical_estimate' end,
            'estimatedResidentDollars', case when offer is not null and i.estimated_value_high is not null
              then round(i.estimated_value_high * 0.30, 2) end,
            'identification', a.analysis->'identification',
            'additionalEvidenceObjectPath', a.analysis->>'additionalEvidenceObjectPath'
          ) order by j.ordinal)
        from jsonb_array_elements(projection->'items') with ordinality j(item, ordinal)
        join public.scan_collection_items i on i.id = (j.item->>'id')::uuid and i.collection_id = c.id
        left join public.scan_capture_analyses a on a.capture_id = i.client_item_id
          and a.resident_user_id = c.resident_user_id and a.analysis->>'analysisId' = i.analysis_id::text
      ), '[]'::jsonb)
    );
end $$;

create or replace function public.resident_collection_history()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then
    raise exception using errcode = '42501', message = 'Resident authentication required.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'collectionId', c.id, 'status', c.status, 'itemCount', c.item_count,
      'createdAt', c.created_at, 'stagedAt', c.staged_at,
      'estimatedResidentDollars', case when c.status = 'STAGED_LOCKED' then e.resident_offer_usd
        when c.item_count = 0 or pending.gross > 0 then round(pending.gross * 0.30, 2) end,
      'fundingReady', false
    ) order by c.created_at desc)
    from public.scan_collections c
    left join public.scan_offer_estimates_private e on e.scan_id = c.staged_scan_id
    cross join lateral (select public.resident_collection_release_gross(c.id) as gross where c.status <> 'STAGED_LOCKED'
      union all select null::numeric where c.status = 'STAGED_LOCKED') pending
    where c.resident_user_id = auth.uid()
  ), '[]'::jsonb);
end $$;

commit;
