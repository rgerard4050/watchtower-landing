begin;

-- Derived Resident asset lifecycle. Inventory, acquisition approvals, staging
-- snapshots and pickup evidence remain the durable authorities.
create function public.resident_asset_lifecycle_status(p_collection_id uuid,p_item_id uuid)
returns text language sql stable security definer set search_path='' as $$
  select case
    when exists (
      select 1
      from public.scan_collections c
      join public.scan_collection_items i on i.collection_id=c.id
      join public.residents r on r.id=c.resident_id
      join public.jobs j on j.scan_id=c.staged_scan_id
        and j.resident_id=c.resident_id
        and j.driver_id is not null
      where c.id=p_collection_id and i.id=p_item_id
        and c.status='STAGED_LOCKED'
        and i.status='accepted' and i.evidence_status='attached'
        and i.review_state is distinct from 'rejected'
        and r.user_id=c.resident_user_id
        and j.pickup_verified_at is not null
        and j.status in ('PICKUP_VERIFIED','SCANNING','INTAKE','PASSPORT','MARKETPLACE','COMPLETED')
        and exists (
          select 1 from public.job_pickup_evidence e
          where e.job_id=j.id and e.scan_id=j.scan_id
            and e.driver_user_id=j.driver_id and e.verification_status='VERIFIED'
        )
        and (select count(distinct e.capture_angle) from public.job_pickup_evidence e
          where e.job_id=j.id and e.scan_id=j.scan_id and e.driver_user_id=j.driver_id
            and e.verification_status='VERIFIED'
            and e.capture_angle in ('wide','detail')) >= 2
        and exists (
          select 1
          from public.resident_staging_verifications v
          join lateral jsonb_array_elements(coalesce(c.staged_snapshot->'items','[]'::jsonb)) snapshot(item) on true
          join lateral jsonb_array_elements(coalesce(v.report->'items','[]'::jsonb)) staged(item) on true
          where v.collection_id=c.id
            and v.id=c.stage_idempotency_key
            and v.collection_version=c.version-1
            and v.report->'visuallyMatched'='true'::jsonb
            and (snapshot.item->>'id')::uuid=i.id
            and (staged.item->>'assetId')::uuid=i.id
            and staged.item->>'outcome'='matched'
        )
    ) then 'PICKUP_VERIFIED'
    when exists (
      select 1
      from public.scan_collection_items i
      join public.scan_collections c on c.id=i.collection_id
      join public.scan_capture_analyses a
        on a.capture_id=i.client_item_id and a.resident_user_id=c.resident_user_id
        and a.status='ANALYZED' and a.analysis->>'analysisId'=i.analysis_id::text
        and a.analysis->>'residentUserId'=c.resident_user_id::text
        and a.analysis->>'imageSha256' ~ '^[0-9a-f]{64}$'
      where i.id=p_item_id and i.collection_id=p_collection_id
        and i.status='accepted' and i.evidence_status='attached'
        and i.review_state is distinct from 'rejected'
        and a.analysis->>'valuationStatus'='approved'
        and (not a.analysis ? 'approvedAcquisition' or exists (
          select 1 from public.resident_capture_valuation_inputs v
          where v.collection_id=c.id and v.capture_id=i.client_item_id
            and v.resident_user_id=c.resident_user_id
            and v.id::text=a.analysis#>>'{approvedAcquisition,approvalId}'
            and v.image_sha256=a.analysis->>'imageSha256'
            and v.additional_image_sha256 is not distinct from a.analysis->>'additionalImageSha256'
            and v.approved_at<=now() and v.expires_at>now()
            and v.revoked_at is null
        ))
    ) then case
      when round(public.resident_collection_release_gross(p_collection_id)*0.30,2)>=40
        and exists (
          select 1 from public.scan_collections c where c.id=p_collection_id and c.item_count>0
            and jsonb_array_length(public.resident_current_staging_assets(c.resident_user_id,c.id))=c.item_count
        )
      then 'STAGING_ELIGIBLE'
      else 'VALUED'
    end
    else 'SCANNED'
  end;
$$;
revoke all on function public.resident_asset_lifecycle_status(uuid,uuid)
  from public,anon,authenticated,service_role;

-- Preserve the latest quote/private projection sanitization and add only a
-- derived lifecycle field. There are no persisted lifecycle columns/triggers.
create or replace function public.resident_public_collection_view(projection jsonb)
returns jsonb language sql stable set search_path='' as $$
  select (projection - array['estimatedHighRecoverableUsd','advisoryEstimateHighUsd','estimatePolicy','stagedSnapshot','routing'])
    || case when jsonb_typeof(projection->'routing')='object' then jsonb_build_object(
      'routing',jsonb_build_object(
        'status',projection#>'{routing,status}','action',projection#>'{routing,action}')) else '{}'::jsonb end
    || jsonb_build_object('items',coalesce((select jsonb_agg(
       (j.item - array['advisoryEstimateLowUsd','advisoryEstimateHighUsd','estimatedValueLow','estimatedValueHigh','identification','summary','materials'])
       || jsonb_build_object(
         'lifecycleStatus',public.resident_asset_lifecycle_status(
           (projection->>'collectionId')::uuid,(j.item->>'id')::uuid),
         'summary',coalesce(public.resident_asset_label(j.item->>'summary'),'Recorded material'),
         'materials',coalesce((select jsonb_agg(public.resident_asset_label(material))
           from jsonb_array_elements_text(case when jsonb_typeof(j.item->'materials')='array'
             then j.item->'materials' else '[]'::jsonb end) as m(material)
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
       order by j.ord)
       from jsonb_array_elements(projection->'items') with ordinality as j(item,ord)), '[]'::jsonb));
$$;
revoke all on function public.resident_public_collection_view(jsonb)
  from public,anon,authenticated,service_role;

notify pgrst,'reload schema';
commit;
