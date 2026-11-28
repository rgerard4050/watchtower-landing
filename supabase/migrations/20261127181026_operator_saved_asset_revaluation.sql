-- Apply after staging's private public-buyer-intelligence migration.
begin;

do $migration$
begin
  if to_regprocedure('public.resident_public_collection_view(jsonb)') is null
    or to_regprocedure('public.resident_collection_release_projection_internal(uuid)') is null
    or to_regclass('public.resident_capture_valuation_inputs') is null then
    raise exception 'Private Resident projections and approved valuation inputs are required.';
  end if;
end $migration$;

create table public.buyer_rate_import_batches (
  fingerprint text primary key check (fingerprint ~ '^[0-9a-f]{64}$'),
  source_kind text not null check (source_kind in ('manual_quote', 'spreadsheet', 'scheduled_report')),
  source_reference text not null check (length(source_reference) between 1 and 500),
  authorization_reference text not null check (length(authorization_reference) between 1 and 500),
  candidates jsonb not null check (jsonb_typeof(candidates) = 'array' and jsonb_array_length(candidates) between 1 and 200),
  recorded_by uuid not null references public.operators(id),
  recorded_at timestamptz not null default now()
);

create table public.resident_asset_revaluation_audit (
  request_id uuid primary key,
  collection_id uuid not null references public.scan_collections(id),
  item_id uuid not null unique references public.scan_collection_items(id),
  approval_id uuid not null references public.resident_capture_valuation_inputs(id),
  operator_id uuid not null references public.operators(id),
  original_analysis_id uuid not null,
  previous_version bigint not null,
  estimated_gross_usd numeric(12,2) not null check (estimated_gross_usd > 0),
  reason text not null check (length(btrim(reason)) between 1 and 1000),
  created_at timestamptz not null default now()
);
alter table public.buyer_rate_import_batches enable row level security;
alter table public.resident_asset_revaluation_audit enable row level security;
revoke all on public.buyer_rate_import_batches, public.resident_asset_revaluation_audit from public, anon, authenticated, service_role;

create function public.operator_require_valuation_access(p_operator_id uuid)
returns void language plpgsql stable set search_path = '' as $$
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role'
    or not exists (select 1 from public.operators where id = p_operator_id) then
    raise exception using errcode = '42501', message = 'Operator access is required.';
  end if;
end $$;
revoke all on function public.operator_require_valuation_access(uuid) from public, anon, authenticated, service_role;

create function public.operator_record_buyer_rate_import(
  p_operator_id uuid, p_fingerprint text, p_source_kind text, p_source_reference text,
  p_authorization_reference text, p_candidates jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.buyer_rate_import_batches%rowtype;
begin
  perform public.operator_require_valuation_access(p_operator_id);
  if p_candidates is null or jsonb_typeof(p_candidates) <> 'array' then
    raise exception using errcode = '22023', message = 'A candidate array is required.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_candidates) r(candidate)
    where candidate->>'sourceType' is distinct from 'import_candidate'
      or candidate->'verified' is distinct from 'false'::jsonb
      or candidate->'active' is distinct from 'false'::jsonb) then
    raise exception using errcode = '22023', message = 'Imported rates must remain inactive candidates.';
  end if;
  insert into public.buyer_rate_import_batches(fingerprint,source_kind,source_reference,authorization_reference,candidates,recorded_by)
    values (p_fingerprint,p_source_kind,p_source_reference,p_authorization_reference,p_candidates,p_operator_id)
    on conflict (fingerprint) do nothing returning * into b;
  if not found then
    select * into strict b from public.buyer_rate_import_batches where fingerprint = p_fingerprint;
    if (b.source_kind,b.source_reference,b.authorization_reference) is distinct from (p_source_kind,p_source_reference,p_authorization_reference)
      or not (b.candidates @> p_candidates and p_candidates @> b.candidates) then
      raise exception using errcode = '23505', message = 'Import fingerprint was used for another batch.';
    end if;
  end if;
  return jsonb_build_object('fingerprint',b.fingerprint,'recordedAt',b.recorded_at,'candidateCount',jsonb_array_length(b.candidates));
end $$;

create function public.operator_saved_asset_valuation_context(p_operator_id uuid, p_item_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  perform public.operator_require_valuation_access(p_operator_id);
  select jsonb_build_object('version',c.version,'summary',i.summary,'collectionId',c.id,
    'available',c.status in ('DRAFT','READY_TO_STAGE') and i.status = 'accepted'
      and i.evidence_status = 'attached' and i.estimated_value_high is null and a.analysis->>'valuationStatus' = 'unavailable',
    'evidencePath',i.evidence_object_path,'additionalEvidencePath',a.analysis->>'additionalEvidenceObjectPath',
    'evidencePrefix',c.resident_user_id || '/' || c.id || '/',
    'identification',a.analysis->'identification','approval',public.resident_capture_approved_valuation(
      c.resident_user_id,c.id,i.client_item_id,a.analysis->>'imageSha256',a.analysis->>'additionalImageSha256'),
    'recorded',case when r.operator_id = p_operator_id then to_jsonb(r) end)
  into result
  from public.scan_collection_items i
  join public.scan_collections c on c.id = i.collection_id
  join public.scan_capture_analyses a on a.capture_id = i.client_item_id and a.resident_user_id = c.resident_user_id
    and a.status = 'ANALYZED' and a.analysis->>'analysisId' = i.analysis_id::text
    and a.analysis->>'residentUserId' = c.resident_user_id::text
  left join public.resident_asset_revaluation_audit r on r.item_id = i.id
  where i.id = p_item_id;
  return result;
end $$;

create function public.operator_apply_saved_asset_valuation(
  p_operator_id uuid, p_item_id uuid, p_approval_id uuid, p_expected_version bigint,
  p_request_id uuid, p_expected_gross_usd numeric, p_reason text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.scan_collections%rowtype;
  i public.scan_collection_items%rowtype;
  v public.resident_capture_valuation_inputs%rowtype;
  receipt jsonb;
  recorded public.resident_asset_revaluation_audit%rowtype;
  payable_weight numeric;
  gross numeric;
  approval_time timestamptz;
begin
  perform public.operator_require_valuation_access(p_operator_id);
  if p_request_id is null or p_item_id is null or p_approval_id is null
    or p_expected_version is null or p_expected_version < 0 or p_expected_gross_usd is null
    or coalesce(length(btrim(p_reason)),0) not between 1 and 1000 then
    raise exception using errcode = '22023', message = 'Choose an approval and supply a reason.';
  end if;
  select c0.* into c from public.scan_collections c0 join public.scan_collection_items i0 on i0.collection_id = c0.id
    where i0.id = p_item_id for update of c0;
  if not found then raise exception using errcode = '55000', message = 'Saved inventory is unavailable.'; end if;
  select * into recorded from public.resident_asset_revaluation_audit where request_id = p_request_id;
  if found then
    if (recorded.operator_id,recorded.item_id,recorded.approval_id,recorded.previous_version,recorded.estimated_gross_usd,recorded.reason)
      is distinct from (p_operator_id,p_item_id,p_approval_id,p_expected_version,p_expected_gross_usd,btrim(p_reason)) then
      raise exception using errcode = '23505', message = 'Request ID was used for a different revaluation.';
    end if;
    return to_jsonb(recorded);
  end if;

  if c.status not in ('DRAFT','READY_TO_STAGE') then
    raise exception using errcode = '55000', message = 'Only editable collections can be revalued.';
  end if;
  if c.version <> p_expected_version then
    raise exception using errcode = '40001', message = 'Collection changed. Review the current version before retrying.';
  end if;
  select * into i from public.scan_collection_items where id = p_item_id for update;
  if not found or i.status <> 'accepted' or i.evidence_status <> 'attached'
    or i.estimated_value_low is not null or i.estimated_value_high is not null or i.estimated_resident_dollars is not null then
    raise exception using errcode = '55000', message = 'Only saved unvalued assets can be revalued.';
  end if;
  select analysis into receipt from public.scan_capture_analyses
    where capture_id = i.client_item_id and resident_user_id = c.resident_user_id and status = 'ANALYZED'
      and analysis->>'analysisId' = i.analysis_id::text and analysis->>'residentUserId' = c.resident_user_id::text
      and analysis->>'valuationStatus' = 'unavailable'
      and analysis#>'{identification,acquisition,inventoryAllowed}' = 'true'::jsonb for update;
  if not found or not exists (
    select 1 from storage.objects where bucket_id = 'collection-evidence' and name = i.evidence_object_path
  ) or (receipt->>'additionalImageSha256' is not null and not exists (
    select 1 from storage.objects where bucket_id = 'collection-evidence' and name = receipt->>'additionalEvidenceObjectPath'
  )) then
    raise exception using errcode = '55000', message = 'Stored capture evidence is required.';
  end if;

  select * into v from public.resident_capture_valuation_inputs
    where id = p_approval_id and collection_id = c.id and resident_user_id = c.resident_user_id
      and capture_id = i.client_item_id and image_sha256 = receipt->>'imageSha256'
      and additional_image_sha256 is not distinct from receipt->>'additionalImageSha256' for share;
  approval_time := clock_timestamp();
  if not found or v.revoked_at is not null or v.approved_at > approval_time or v.expires_at <= approval_time then
    raise exception using errcode = '55000', message = 'A current approval bound to the stored photos is required.';
  end if;
  -- The server checks eligibility, specialist clearance, and costs using calculateRecovery.
  -- Recompute the amount from the locked approval so the caller cannot supply a price.
  payable_weight := (v.measurement->>'weightLb')::numeric * (1 - (v.measurement->>'nonPayablePercent')::numeric / 100);
  gross := floor(payable_weight * (v.buyer_rate->>'pricePerLb')::numeric * 100 + 0.00000001) / 100;
  if gross is null or gross::text in ('NaN','Infinity','-Infinity') or gross <= 0 or gross > 9999999999.99
    or gross is distinct from p_expected_gross_usd
    or v.measurement->>'tradeGrade' is distinct from v.buyer_rate->>'tradeGrade'
    or v.buyer_rate->>'currency' is distinct from 'USD' or v.buyer_rate->>'unit' is distinct from 'lb'
    or v.buyer_rate->'verified' is distinct from 'true'::jsonb or v.buyer_rate->'active' is distinct from 'true'::jsonb then
    raise exception using errcode = '22023', message = 'Approved valuation inputs or amount changed.';
  end if;

  insert into public.resident_asset_revaluation_audit(request_id,collection_id,item_id,approval_id,operator_id,
    original_analysis_id,previous_version,estimated_gross_usd,reason)
    values (p_request_id,c.id,i.id,v.id,p_operator_id,i.analysis_id,c.version,gross,btrim(p_reason)) returning * into recorded;
  update public.scan_collection_items set estimated_value_low = gross, estimated_value_high = gross,
    estimated_resident_dollars = 0 where id = i.id;
  update public.scan_capture_analyses set analysis = receipt || jsonb_build_object(
    'valuationStatus','approved','estimatedValueLow',gross,'estimatedValueHigh',gross,
    'approvedAcquisition',jsonb_build_object('approvalId',v.id),
    'identification',receipt->'identification' || jsonb_build_object('approvedValuationExpiresAt',v.expires_at)
  ) where capture_id = i.client_item_id and resident_user_id = c.resident_user_id;
  update public.scan_collections set version = version + 1 where id = c.id;
  perform public.recompute_resident_collection(c.id);
  return to_jsonb(recorded);
end $$;

revoke all on function public.operator_record_buyer_rate_import(uuid,text,text,text,text,jsonb),
  public.operator_saved_asset_valuation_context(uuid,uuid),
  public.operator_apply_saved_asset_valuation(uuid,uuid,uuid,bigint,uuid,numeric,text)
  from public, anon, authenticated, service_role;
grant execute on function public.operator_record_buyer_rate_import(uuid,text,text,text,text,jsonb),
  public.operator_saved_asset_valuation_context(uuid,uuid),
  public.operator_apply_saved_asset_valuation(uuid,uuid,uuid,bigint,uuid,numeric,text) to service_role;

-- Match per-item presentation to the live eligibility check while preserving locked snapshots.
create or replace function public.resident_collection_release_projection_internal(p_collection_id uuid)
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
      'estimatedResidentDollars',offer,'meetsMinimumOffer',coalesce(offer >= 40,false),
      'acceptsUnvaluedAssets',public.resident_unvalued_assets_enabled(),'fundingReady',false,
      'items',coalesce((
        select jsonb_agg((j.item - array['advisoryEstimateLowUsd','advisoryEstimateHighUsd'])
          || jsonb_build_object(
            'valuationStatus',case when item_offer.show_estimate is not true then 'unavailable'
              when a.analysis->>'valuationStatus' = 'approved' then 'approved' else 'historical_estimate' end,
            'estimatedResidentDollars',case when item_offer.show_estimate then round(i.estimated_value_high * 0.30, 2) end,
            'identification',a.analysis->'identification','additionalEvidenceObjectPath',a.analysis->>'additionalEvidenceObjectPath'
          ) order by j.ordinal)
        from jsonb_array_elements(projection->'items') with ordinality j(item, ordinal)
        join public.scan_collection_items i on i.id = (j.item->>'id')::uuid and i.collection_id = c.id
        left join public.scan_capture_analyses a on a.capture_id = i.client_item_id
          and a.resident_user_id = c.resident_user_id and a.analysis->>'analysisId' = i.analysis_id::text
        cross join lateral (select case
          when offer is null or i.estimated_value_high is null then false
          when c.status = 'STAGED_LOCKED' or not coalesce(a.analysis ? 'approvedAcquisition',false) then true
          else (public.resident_capture_approved_valuation(c.resident_user_id,c.id,i.client_item_id,
            a.analysis->>'imageSha256',a.analysis->>'additionalImageSha256')->>'id')
            = a.analysis#>>'{approvedAcquisition,approvalId}' end as show_estimate) item_offer
      ),'[]'::jsonb)
    );
end $$;

notify pgrst, 'reload schema';
commit;
