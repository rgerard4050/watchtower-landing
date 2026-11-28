begin;

create table public.resident_staging_verifications (
  id uuid primary key,
  collection_id uuid not null references public.scan_collections(id),
  collection_version bigint not null,
  evidence jsonb not null,
  report jsonb not null,
  created_at timestamptz not null default now()
);
create index resident_staging_verifications_collection_idx
  on public.resident_staging_verifications(collection_id,created_at desc);
alter table public.resident_staging_verifications enable row level security;
revoke all on public.resident_staging_verifications from public,anon,authenticated,service_role;

create function public.resident_current_staging_assets(p_resident uuid,p_collection uuid)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_agg(jsonb_build_object('assetId',i.id,'originalPath',i.evidence_object_path,
    'originalHash',a.analysis->>'imageSha256','additionalPath',a.analysis->>'additionalEvidenceObjectPath',
    'additionalHash',a.analysis->>'additionalImageSha256') order by i.id)
  from public.scan_collection_items i
  join public.scan_capture_analyses a on a.capture_id=i.client_item_id and a.resident_user_id=p_resident
    and a.status='ANALYZED' and a.analysis->>'analysisId'=i.analysis_id::text
  join public.resident_capture_valuation_inputs v on v.id::text=a.analysis#>>'{approvedAcquisition,approvalId}'
    and v.capture_id=i.client_item_id and v.resident_user_id=p_resident and v.collection_id=p_collection
    and v.image_sha256=a.analysis->>'imageSha256' and v.additional_image_sha256 is not distinct from a.analysis->>'additionalImageSha256'
    and v.revoked_at is null and v.approved_at<=now() and v.expires_at>now()
  where i.collection_id=p_collection and i.status='accepted' and i.evidence_status='attached'
    and a.analysis->>'valuationStatus'='approved' and i.evidence_object_path is not null;
$$;
revoke all on function public.resident_current_staging_assets(uuid,uuid) from public,anon,authenticated,service_role;

create function public.resident_staging_verification_context(p_resident uuid,p_collection uuid,p_version bigint,p_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  selected public.scan_collections%rowtype;
  previous public.resident_staging_verifications%rowtype;
  assets jsonb;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then
    raise exception using errcode='42501',message='Server authorization required.';
  end if;
  select c.* into selected from public.scan_collections c join public.residents r on r.id=c.resident_id
    where c.id=p_collection and c.resident_user_id=p_resident and r.user_id=p_resident and r.account_status='active';
  if not found then raise exception using errcode='42501',message='Collection is unavailable.'; end if;
  if selected.status not in ('DRAFT','READY_TO_STAGE') or selected.version is distinct from p_version then
    raise exception using errcode='40001',message='Collection changed. Review the current inventory.';
  end if;
  if round(public.resident_collection_release_gross(p_collection)*0.30,2)<40 then
    raise exception using errcode='22023',message='Your confirmed offer must reach $40.';
  end if;
  assets:=public.resident_current_staging_assets(p_resident,p_collection);
  if assets is null or jsonb_array_length(assets)<>selected.item_count then
    raise exception using errcode='55000',message='Every item needs current confirmed valuation and original evidence.';
  end if;
  select * into previous from public.resident_staging_verifications where id=p_id;
  if found and (previous.collection_id<>p_collection or previous.collection_version<>p_version) then
    raise exception using errcode='23505',message='Staging attempt belongs to another collection version.';
  end if;
  return jsonb_build_object('assets',assets,'report',previous.report,'evidence',previous.evidence);
end $$;

create function public.resident_record_staging_verification(p_resident uuid,p_collection uuid,p_version bigint,
  p_id uuid,p_evidence jsonb,p_report jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  context jsonb;
  prefix text := p_resident||'/'||p_collection||'/staging/';
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then
    raise exception using errcode='42501',message='Server authorization required.';
  end if;
  perform 1 from public.scan_collections where id=p_collection and resident_user_id=p_resident for update;
  context:=public.resident_staging_verification_context(p_resident,p_collection,p_version,p_id);
  if context->'report'<>'null'::jsonb then
    if context->'evidence' is distinct from p_evidence then
      raise exception using errcode='23505',message='A staging attempt cannot be reused with different photos.';
    end if;
    return context->'report';
  end if;
  if p_id is null or jsonb_typeof(p_evidence) is distinct from 'array' or jsonb_array_length(p_evidence) not between 1 and 4
    or p_report->>'phase' is distinct from 'staging' or jsonb_typeof(p_report->'items') is distinct from 'array'
    or jsonb_typeof(p_report->'visuallyMatched') is distinct from 'boolean'
    or exists(select 1 from jsonb_array_elements(p_evidence) photo
      where coalesce(photo->>'id','') !~ '^[0-9a-f-]{36}$' or coalesce(photo->>'hash','') !~ '^[0-9a-f]{64}$'
        or not exists(select 1 from storage.objects where bucket_id='collection-evidence' and name=prefix||(photo->>'id')||'.jpg'))
    or (select count(distinct photo->>'hash') from jsonb_array_elements(p_evidence) photo)<>jsonb_array_length(p_evidence)
    or (select count(distinct photo->>'id') from jsonb_array_elements(p_evidence) photo)<>jsonb_array_length(p_evidence)
    or (select array_agg(row->>'assetId' order by row->>'assetId') from jsonb_array_elements(p_report->'items') row)
       is distinct from (select array_agg(row->>'assetId' order by row->>'assetId') from jsonb_array_elements(context->'assets') row)
    or ((p_report->>'visuallyMatched')::boolean and
      (p_report->'findings' is distinct from '[]'::jsonb or exists(select 1 from jsonb_array_elements(p_report->'items') row
        where row->>'outcome' is distinct from 'matched' or jsonb_typeof(row->'checkpointPhotoIds') is distinct from 'array'
          or jsonb_array_length(row->'checkpointPhotoIds')=0 or exists(
            select 1 from jsonb_array_elements_text(row->'checkpointPhotoIds') as checkpoint(id)
            where not exists(select 1 from jsonb_array_elements(p_evidence) photo where photo->>'id'=checkpoint.id))))) then
    raise exception using errcode='22023',message='The verification report must cover the current inventory and stored staging evidence.';
  end if;
  insert into public.resident_staging_verifications(id,collection_id,collection_version,evidence,report)
    values(p_id,p_collection,p_version,p_evidence,p_report);
  return p_report;
end $$;

create function public.resident_lock_verified_staging(p_collection_id uuid,p_expected_version bigint,p_idempotency_key uuid,p_capture_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare selected public.scan_collections%rowtype;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) or not exists (
    select 1 from public.resident_staging_verifications v join public.scan_collections c on c.id=v.collection_id
    where v.id=p_idempotency_key and v.collection_id=p_collection_id and v.collection_version=p_expected_version
      and c.resident_user_id=auth.uid() and v.report->'visuallyMatched'='true'::jsonb
      and exists (select 1 from jsonb_array_elements(v.evidence) photo where photo->>'id'=p_capture_id::text)
  ) then
    raise exception using errcode='42501',message='A matching staging verification is required.';
  end if;
  select * into selected from public.scan_collections where id=p_collection_id for update;
  if selected.status<>'STAGED_LOCKED' and coalesce(jsonb_array_length(
    public.resident_current_staging_assets(auth.uid(),p_collection_id)),0)<>selected.item_count then
    raise exception using errcode='55000',message='Current confirmed valuation is required for every item.';
  end if;
  return public.resident_collection_lock_release(p_collection_id,p_expected_version,p_idempotency_key,p_capture_id);
end $$;

create function public.operator_read_staging_verification(p_operator uuid,p_collection uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform public.operator_require_valuation_access(p_operator);
  return (select to_jsonb(v) from public.resident_staging_verifications v where v.collection_id=p_collection
    order by v.created_at desc,v.id desc limit 1);
end $$;

revoke all on function public.resident_staging_verification_context(uuid,uuid,bigint,uuid),
  public.resident_record_staging_verification(uuid,uuid,bigint,uuid,jsonb,jsonb),public.operator_read_staging_verification(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.resident_staging_verification_context(uuid,uuid,bigint,uuid),
  public.resident_record_staging_verification(uuid,uuid,bigint,uuid,jsonb,jsonb),public.operator_read_staging_verification(uuid,uuid)
  to service_role;
revoke all on function public.resident_lock_verified_staging(uuid,bigint,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.resident_lock_verified_staging(uuid,bigint,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
