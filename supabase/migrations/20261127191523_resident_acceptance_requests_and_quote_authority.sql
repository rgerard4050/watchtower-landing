begin;

create table public.resident_operator_requests (
  id uuid primary key,
  resident_user_id uuid not null references auth.users(id),
  collection_id uuid not null references public.scan_collections(id),
  item_id uuid references public.scan_collection_items(id),
  capture_id uuid,
  analysis_id uuid,
  image_sha256 text check (image_sha256 ~ '^[0-9a-f]{64}$'),
  primary_path text,
  additional_path text,
  summary text,
  kind text not null check (kind in ('collection_support','handling_review')),
  reason text not null check (reason in ('missing','damaged','withdrawn','unsafe','other','handling_hold')),
  status text not null default 'submitted' check (status in ('submitted','in_review','resolved')),
  reviewed_by uuid references public.operators(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check ((kind = 'handling_review') = (capture_id is not null and analysis_id is not null and image_sha256 is not null and primary_path is not null))
);
create index resident_operator_requests_owner_idx on public.resident_operator_requests(resident_user_id,collection_id,created_at desc);
alter table public.resident_operator_requests enable row level security;
revoke all on public.resident_operator_requests from public,anon,authenticated,service_role;

create function public.resident_operator_request_status(p_resident_id uuid,p_collection_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc),'[]'::jsonb) from (
    select id,kind,reason,status,created_at,item_id,capture_id from public.resident_operator_requests
    where auth.jwt()->>'role' = 'service_role' and resident_user_id = p_resident_id and collection_id = p_collection_id
    order by created_at desc limit 30
  ) r;
$$;

create function public.resident_submit_operator_request(p_resident_id uuid,p_collection_id uuid,p_request_id uuid,
  p_kind text,p_reason text,p_item_id uuid,p_review jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  selected public.resident_operator_requests%rowtype;
  capture uuid := (p_review->>'captureId')::uuid;
  analysis uuid := (p_review->>'analysisId')::uuid;
  image_hash text := p_review->>'imageSha256';
  extra_hash text := p_review->>'additionalImageSha256';
  v_primary_path text;
  v_additional_path text;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then
    raise exception using errcode='42501',message='Server authorization required.';
  end if;
  perform 1 from public.scan_collections c join public.residents r on r.id = c.resident_id
    where c.id=p_collection_id and c.resident_user_id=p_resident_id and r.user_id=p_resident_id
      and r.account_status='active' for update of c;
  if not found then raise exception using errcode='42501',message='Collection is unavailable.'; end if;
  if p_request_id is null or p_kind is null or p_reason is null then
    raise exception using errcode='22023',message='A request and reason are required.';
  end if;
  if p_item_id is not null and not exists (select 1 from public.scan_collection_items i where i.id=p_item_id and i.collection_id=p_collection_id) then
    raise exception using errcode='42501',message='This item does not belong to the collection.';
  end if;
  if p_kind='handling_review' then
    if p_reason <> 'handling_hold' or p_item_id is not null or capture is null or analysis is null
      or coalesce(image_hash,'') !~ '^[0-9a-f]{64}$' or (extra_hash is not null and extra_hash !~ '^[0-9a-f]{64}$') then
      raise exception using errcode='22023',message='A verified held capture is required.';
    end if;
    v_primary_path := p_resident_id || '/' || p_collection_id || '/review/' || image_hash || '.jpg';
    if extra_hash is not null then v_additional_path := p_resident_id || '/' || p_collection_id || '/review/' || extra_hash || '.jpg'; end if;
    if not exists (select 1 from storage.objects where bucket_id='collection-evidence' and name=v_primary_path)
      or (v_additional_path is not null and not exists (select 1 from storage.objects where bucket_id='collection-evidence' and name=v_additional_path)) then
      raise exception using errcode='22023',message='Review evidence is unavailable.';
    end if;
  elsif p_kind <> 'collection_support' or p_review is not null or p_reason not in ('missing','damaged','withdrawn','unsafe','other') then
    raise exception using errcode='22023',message='Choose a valid support reason.';
  end if;

  select * into selected from public.resident_operator_requests where id=p_request_id;
  if found and (selected.resident_user_id,selected.collection_id,selected.kind,selected.reason,selected.item_id,selected.image_sha256,selected.additional_path)
    is distinct from (p_resident_id,p_collection_id,p_kind,p_reason,p_item_id,image_hash,v_additional_path) then
    raise exception using errcode='23505',message='Request identifier is already used.';
  end if;
  if not found then
    select * into selected from public.resident_operator_requests
      where resident_user_id=p_resident_id and collection_id=p_collection_id and kind=p_kind and reason=p_reason
      and item_id is not distinct from p_item_id and image_sha256 is not distinct from image_hash
      and additional_path is not distinct from v_additional_path
      and status in ('submitted','in_review') order by created_at desc limit 1;
  end if;
  if selected.id is null then
    insert into public.resident_operator_requests(id,resident_user_id,collection_id,item_id,capture_id,analysis_id,image_sha256,
      primary_path,additional_path,summary,kind,reason)
    values(p_request_id,p_resident_id,p_collection_id,p_item_id,capture,analysis,image_hash,v_primary_path,v_additional_path,left(p_review->>'summary',200),p_kind,p_reason)
    returning * into selected;
  end if;
  return jsonb_build_object('id',selected.id,'status',selected.status,'created_at',selected.created_at);
end $$;

create function public.operator_list_resident_requests(p_operator_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.operator_require_valuation_access(p_operator_id);
  return (select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc),'[]'::jsonb)
    from (select q.*,coalesce(q.primary_path,i.evidence_object_path,c.final_staging_photo_path) as display_path,
      coalesce(q.additional_path,e.analysis->>'additionalEvidenceObjectPath') as supplemental_path
      from public.resident_operator_requests q join public.scan_collections c on c.id=q.collection_id
      left join public.scan_collection_items i on i.id=q.item_id and i.collection_id=q.collection_id
      left join public.scan_capture_analyses e on e.capture_id=i.client_item_id and e.resident_user_id=q.resident_user_id
        and e.status='ANALYZED' and e.analysis->>'analysisId'=i.analysis_id::text
      where q.status in ('submitted','in_review') order by q.created_at desc limit 50) r);
end $$;

create function public.operator_review_resident_request(p_operator_id uuid,p_request_id uuid,p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare selected public.resident_operator_requests%rowtype;
begin
  perform public.operator_require_valuation_access(p_operator_id);
  if p_status is null or p_status not in ('in_review','resolved') then
    raise exception using errcode='22023',message='Choose a valid request status.';
  end if;
  select * into selected from public.resident_operator_requests where id=p_request_id for update;
  if not found then raise exception using errcode='55000',message='Request is unavailable.'; end if;
  if selected.status not in ('resolved',p_status) then
    update public.resident_operator_requests set status=p_status,reviewed_by=p_operator_id,reviewed_at=now()
      where id=p_request_id returning * into selected;
  end if;
  return jsonb_build_object('id',selected.id,'status',selected.status);
end $$;

-- Record approved inputs and apply the existing audit command in one transaction.
create function public.operator_record_saved_asset_quote(p_operator_id uuid,p_item_id uuid,p_request_id uuid,
  p_expected_version bigint,p_gross numeric,p_reason text,p_rate jsonb,p_measurement jsonb,p_costs jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item public.scan_collection_items%rowtype;
  bucket public.scan_collections%rowtype;
  stored jsonb;
  approved public.resident_capture_valuation_inputs%rowtype;
begin
  perform public.operator_require_valuation_access(p_operator_id);
  select * into item from public.scan_collection_items where id=p_item_id;
  select * into bucket from public.scan_collections where id=item.collection_id for update;
  if not found then raise exception using errcode='55000',message='Saved asset is unavailable.'; end if;
  select * into approved from public.resident_capture_valuation_inputs where id=p_request_id;
  if found then
    if (approved.approved_by,approved.collection_id,approved.capture_id,approved.buyer_rate,approved.measurement,approved.recovery_costs)
      is distinct from (p_operator_id,bucket.id,item.client_item_id,p_rate,p_measurement,p_costs) then
      raise exception using errcode='23505',message='Quote request is already used.';
    end if;
  else
    if p_rate->>'sourceType' is distinct from 'confirmed_buyer_quote'
      or p_rate->>'verifiedBy' is distinct from p_operator_id::text or p_measurement->>'verifiedBy' is distinct from p_operator_id::text
      or coalesce(p_rate->>'evidenceReference','')='' or coalesce(p_measurement->>'evidenceReference','')=''
      or coalesce(p_costs->>'evidenceReference','')='' then
      raise exception using errcode='22023',message='Documented quote, measurement and cost evidence are required.';
    end if;
    select analysis into stored from public.scan_capture_analyses where capture_id=item.client_item_id
      and resident_user_id=bucket.resident_user_id and status='ANALYZED' and analysis->>'analysisId'=item.analysis_id::text;
    if not found then raise exception using errcode='55000',message='Stored asset evidence is unavailable.'; end if;
    insert into public.resident_capture_valuation_inputs(id,capture_id,collection_id,resident_user_id,image_sha256,additional_image_sha256,
      approved_by,buyer_rate,measurement,recovery_costs,expires_at)
    values(p_request_id,item.client_item_id,bucket.id,bucket.resident_user_id,stored->>'imageSha256',stored->>'additionalImageSha256',
      p_operator_id,p_rate,p_measurement,p_costs,(p_rate->>'expiresAt')::timestamptz);
  end if;
  return public.operator_apply_saved_asset_valuation(p_operator_id,p_item_id,p_request_id,p_expected_version,p_request_id,p_gross,p_reason);
end $$;

revoke all on function public.resident_operator_request_status(uuid,uuid),
  public.resident_submit_operator_request(uuid,uuid,uuid,text,text,uuid,jsonb),public.operator_list_resident_requests(uuid),
  public.operator_review_resident_request(uuid,uuid,text),public.operator_record_saved_asset_quote(uuid,uuid,uuid,bigint,numeric,text,jsonb,jsonb,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.resident_operator_request_status(uuid,uuid),
  public.resident_submit_operator_request(uuid,uuid,uuid,text,text,uuid,jsonb),public.operator_list_resident_requests(uuid),
  public.operator_review_resident_request(uuid,uuid,text),public.operator_record_saved_asset_quote(uuid,uuid,uuid,bigint,numeric,text,jsonb,jsonb,jsonb) to service_role;

create function public.resident_asset_label(value text)
returns text language sql immutable set search_path = '' as $$
  select case when value !~* 'https?:|\m(trademark|boardsort|rockaway|cmc recycling|buyer|purchasing|gross|margin|trade grade|processing costs?|yard acceptance)\M'
    then left(nullif(btrim(value),''),200) end;
$$;
revoke all on function public.resident_asset_label(text) from public,anon,authenticated,service_role;

-- Preserve photos, history amounts and routing gates while discarding internal analysis fields.
create or replace function public.resident_public_collection_view(projection jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select (projection - array['estimatedHighRecoverableUsd','advisoryEstimateHighUsd','estimatePolicy','stagedSnapshot','routing'])
    || case when jsonb_typeof(projection->'routing') = 'object' then jsonb_build_object('routing',jsonb_build_object(
        'status',projection#>'{routing,status}','action',projection#>'{routing,action}')) else '{}'::jsonb end
    || jsonb_build_object('items',coalesce((select jsonb_agg(
       (j.item - array['advisoryEstimateLowUsd','advisoryEstimateHighUsd','estimatedValueLow','estimatedValueHigh','identification','summary','materials'])
       || jsonb_build_object('summary',coalesce(public.resident_asset_label(j.item->>'summary'),'Recorded material'),
        'materials',coalesce((select jsonb_agg(public.resident_asset_label(material))
          from jsonb_array_elements_text(case when jsonb_typeof(j.item->'materials')='array' then j.item->'materials' else '[]'::jsonb end) as m(material)
          where public.resident_asset_label(material) is not null),'[]'::jsonb),
        'identification',case when jsonb_typeof(j.item->'identification')='object' then jsonb_strip_nulls(jsonb_build_object(
          'objectName',public.resident_asset_label(j.item#>>'{identification,objectName}'),
          'modelNumber',public.resident_asset_label(j.item#>>'{identification,modelNumber}'),
          'manufacturer',public.resident_asset_label(j.item#>>'{identification,manufacturer}'),
          'acquisitionCategory',public.resident_asset_label(j.item#>>'{identification,acquisitionCategory}'),
          'approvedValuationExpiresAt',j.item#>'{identification,approvedValuationExpiresAt}',
          'indicativeValuation',case when j.item#>>'{identification,indicativeValuation,kind}'='indicative_market' then jsonb_build_object(
             'kind','indicative_market','residentLowUsd',j.item#>'{identification,indicativeValuation,residentLowUsd}',
             'residentHighUsd',j.item#>'{identification,indicativeValuation,residentHighUsd}',
             'expiresAt',j.item#>'{identification,indicativeValuation,expiresAt}') end)) end)
       order by j.ord) from jsonb_array_elements(projection->'items') with ordinality as j(item,ord)), '[]'::jsonb));
$$;

alter function public.resident_collection_history() rename to resident_collection_history_internal;
revoke all on function public.resident_collection_history_internal() from public,anon,authenticated,service_role;
create function public.resident_collection_history()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg((item - 'status') || jsonb_build_object(
    'status',case when item->>'status' in ('DRAFT','READY_TO_STAGE') then 'open' else item->>'status' end,
    'meetsMinimumOffer',coalesce((item->>'estimatedResidentDollars')::numeric >= 40,false)) order by ord),'[]'::jsonb)
  from jsonb_array_elements(public.resident_collection_history_internal()) with ordinality as history(item,ord);
$$;
revoke all on function public.resident_collection_history() from public,anon,authenticated,service_role;
grant execute on function public.resident_collection_history() to authenticated;

-- Legacy raw reads must not bypass the collection and event projections.
revoke select (summary,normalized_materials) on public.scan_collection_items from public,anon,authenticated;
revoke select on public.material_events from public,anon,authenticated;
revoke select (payload,routing_policy,routing_reason) on public.material_events from public,anon,authenticated;
grant select (id,event_type,collection_id,scan_id,actor_user_id,routing_status,routing_action,created_at,routed_at)
  on public.material_events to authenticated;

notify pgrst, 'reload schema';
commit;
