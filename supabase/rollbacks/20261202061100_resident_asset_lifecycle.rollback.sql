begin;

-- Restore the 20261127 Resident projection contract exactly.
create or replace function public.resident_public_collection_view(projection jsonb)
returns jsonb language sql immutable set search_path='' as $$
  select (projection - array['estimatedHighRecoverableUsd','advisoryEstimateHighUsd','estimatePolicy','stagedSnapshot','routing'])
    || case when jsonb_typeof(projection->'routing')='object' then jsonb_build_object(
      'routing',jsonb_build_object(
        'status',projection#>'{routing,status}','action',projection#>'{routing,action}')) else '{}'::jsonb end
    || jsonb_build_object('items',coalesce((select jsonb_agg(
       (j.item - array['advisoryEstimateLowUsd','advisoryEstimateHighUsd','estimatedValueLow','estimatedValueHigh','identification','summary','materials'])
       || jsonb_build_object(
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

drop function if exists public.resident_asset_lifecycle_status(uuid,uuid);

notify pgrst,'reload schema';
commit;
