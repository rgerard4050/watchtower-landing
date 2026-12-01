
begin;

create table public.operator_asset_classification_corrections (
  request_id uuid primary key,
  collection_id uuid not null
    references public.scan_collections(id),
  item_id uuid not null
    references public.scan_collection_items(id),
  operator_id uuid not null
    references public.operators(id),
  original_analysis_id uuid not null,
  collection_version bigint not null
    check (collection_version >= 0),
  corrected_object_name text not null
    check (length(btrim(corrected_object_name)) between 1 and 200),
  material_id text not null
    check (material_id in (
      'circuit_board',
      'processor',
      'computer_memory',
      'connector_scrap',
      'electronics_device',
      'hard_drive',
      'electronics_parts'
    )),
  reason text not null
    check (length(btrim(reason)) between 1 and 1000),
  evidence_reference text not null
    check (length(btrim(evidence_reference)) between 1 and 1000),
  created_at timestamptz not null default clock_timestamp()
);

create index operator_classification_history_idx
  on public.operator_asset_classification_corrections
  (item_id, created_at desc, request_id);

alter table public.operator_asset_classification_corrections
  enable row level security;

revoke all on public.operator_asset_classification_corrections
  from public, anon, authenticated, service_role;

create function public.operator_check_classification_eligibility(
  p_operator_id uuid,
  p_item_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.operator_require_valuation_access(p_operator_id);

  return exists (
    select 1
    from public.scan_collection_items i
    join public.scan_collections c
      on c.id = i.collection_id
    join public.scan_capture_analyses a
      on a.capture_id = i.client_item_id
      and a.resident_user_id = c.resident_user_id
      and a.analysis->>'analysisId' = i.analysis_id::text
    where i.id = p_item_id
      and c.status in ('DRAFT','READY_TO_STAGE')
      and i.status = 'accepted'
      and i.evidence_status = 'attached'
      and i.estimated_value_low is null
      and i.estimated_value_high is null
      and i.estimated_resident_dollars is null
      and a.status = 'ANALYZED'
      and a.analysis->>'valuationStatus' = 'unavailable'
      and a.analysis#>'{identification,acquisition,inventoryAllowed}'
        = 'true'::jsonb
      and a.analysis#>'{identification,safetyHold}'
        = 'false'::jsonb
      and a.analysis#>>'{identification,evidenceOrigin}'
        = 'camera_scene'
      and exists (
        select 1 from storage.objects
        where bucket_id = 'collection-evidence'
          and name = i.evidence_object_path
      ) and (a.analysis->>'additionalImageSha256' is null or exists (select 1 from storage.objects where bucket_id='collection-evidence' and name=a.analysis->>'additionalEvidenceObjectPath'))
  );
end;
$$;

revoke all on function
  public.operator_check_classification_eligibility(uuid,uuid)
  from public, anon, authenticated, service_role;

grant execute on function
  public.operator_check_classification_eligibility(uuid,uuid)
  to service_role;

create function public.operator_record_classification_correction(
  p_operator_id uuid,
  p_item_id uuid,
  p_request_id uuid,
  p_expected_version bigint,
  p_object_name text,
  p_material_id text,
  p_reason text,
  p_evidence_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.scan_collections%rowtype;
  i public.scan_collection_items%rowtype;
  r public.operator_asset_classification_corrections%rowtype;
begin
  perform public.operator_require_valuation_access(p_operator_id);

  select c0.* into c
  from public.scan_collections c0
  join public.scan_collection_items i0
    on i0.collection_id = c0.id
  where i0.id = p_item_id
  for update of c0;

  if not found then
    raise exception using errcode = '55000',
      message = 'Asset unavailable.';
  end if;

  select * into i
  from public.scan_collection_items
  where id = p_item_id
    and collection_id = c.id
  for update;

  select * into r
  from public.operator_asset_classification_corrections
  where request_id = p_request_id;

  if found then
    if (
      r.operator_id,
      r.item_id,
      r.collection_version,
      r.corrected_object_name,
      r.material_id,
      r.reason,
      r.evidence_reference
    ) is distinct from (
      p_operator_id,
      p_item_id,
      p_expected_version,
      btrim(p_object_name),
      p_material_id,
      btrim(p_reason),
      btrim(p_evidence_reference)
    ) then
      raise exception using errcode = '23505',
        message = 'Correction request already used.';
    end if;

    return to_jsonb(r);
  end if;

  if c.version is distinct from p_expected_version then
    raise exception using errcode = '40001',
      message = 'Collection changed. Refresh the asset.';
  end if;

  perform 1 from public.scan_capture_analyses where capture_id=i.client_item_id and resident_user_id=c.resident_user_id and analysis->>'analysisId'=i.analysis_id::text for update;
  if not found then raise exception using errcode='55000',message='Original analysis unavailable.'; end if;

  if not public.operator_check_classification_eligibility(
    p_operator_id, p_item_id
  ) then
    raise exception using errcode = '55000',
      message = 'Asset is not eligible for correction.';
  end if;

  insert into public.operator_asset_classification_corrections (
    request_id,
    collection_id,
    item_id,
    operator_id,
    original_analysis_id,
    collection_version,
    corrected_object_name,
    material_id,
    reason,
    evidence_reference
  ) values (
    p_request_id,
    c.id,
    i.id,
    p_operator_id,
    i.analysis_id,
    c.version,
    btrim(p_object_name),
    p_material_id,
    btrim(p_reason),
    btrim(p_evidence_reference)
  ) returning * into r;

  update public.scan_collections
  set version = version + 1
  where id = c.id;

  return to_jsonb(r);
end;
$$;

revoke all on function
  public.operator_record_classification_correction(
    uuid,uuid,uuid,bigint,text,text,text,text
  )
  from public, anon, authenticated, service_role;

grant execute on function
  public.operator_record_classification_correction(
    uuid,uuid,uuid,bigint,text,text,text,text
  )
  to service_role;

notify pgrst, 'reload schema';

commit;
