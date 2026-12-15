-- Isolated assertions to run after the actual lifecycle rollback file.
begin;

do $$
declare
  projection jsonb := jsonb_build_object(
    'collectionId','00000000-0000-4000-8000-000000000001',
    'routing',jsonb_build_object('status','PRIVATE','action','REQUEST_PICKUP'),
    'items',jsonb_build_array(jsonb_build_object(
      'id','00000000-0000-4000-8000-000000000002',
      'summary','Metallic buyer trade summary',
      'materials',jsonb_build_array('Copper','https://buyer.invalid'),
      'identification',jsonb_build_object(
        'objectName','Copper fixture',
        'approvedAcquisition',jsonb_build_object('approvalId','secret')),
      'estimatedValueHigh',200))
  );
  result jsonb;
begin
  result := public.resident_public_collection_view(projection);
  if result ? 'lifecycleStatus' or result->'items'->0 ? 'lifecycleStatus' then
    raise exception 'Rollback retained lifecycle projection.';
  end if;
  if result->'items'->0->>'summary' is distinct from 'Recorded material'
    or result->'items'->0->'materials' is distinct from '["Copper"]'::jsonb
  then raise exception 'Rollback changed label sanitization.';
  end if;
  if public.resident_public_collection_view(projection)->'items'->0->'identification' ? 'approvedAcquisition' then
    raise exception 'Rollback leaked approved acquisition details.';
  end if;
  if to_regprocedure('public.resident_asset_lifecycle_status(uuid,uuid)') is not null then
    raise exception 'Rollback did not remove derived lifecycle function.';
  end if;
end $$;

select 'rollback restored previous projection contract and removed lifecycle function' as result;
rollback;
