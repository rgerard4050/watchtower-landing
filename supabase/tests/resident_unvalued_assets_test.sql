-- Isolated database only. The transaction leaves no fixture data.
begin;
do $$
<<test_case>>
declare
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  collection_id uuid;
  capture_id uuid := gen_random_uuid();
  replay_capture uuid := gen_random_uuid();
  analysis_id uuid := gen_random_uuid();
  base_path text;
  receipt jsonb;
  result jsonb;
begin
  insert into auth.users(id) values (owner_id), (other_id);
  insert into public.residents(user_id, wallet_id) values (owner_id, owner_id::text);
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  result := public.resident_collection_open_release(false);
  collection_id := (result->>'collectionId')::uuid;
  if (result->>'acceptsUnvaluedAssets')::boolean is distinct from true
    or (result->>'estimatedResidentDollars')::numeric is distinct from 0 then
    raise exception 'Expected an enabled empty collection: %', result;
  end if;
  if has_function_privilege('authenticated','public.resident_collection_prepare_asset(uuid,uuid,uuid,bigint,uuid,text)','execute')
    or has_function_privilege('authenticated','public.resident_collection_commit_item_release(uuid,uuid,uuid,bigint,jsonb)','execute')
    or has_any_column_privilege('authenticated','public.scan_collection_items','INSERT,UPDATE') then
    raise exception 'Browser inventory write bypass.';
  end if;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  base_path := owner_id || '/' || collection_id || '/' || capture_id || '/' || analysis_id;
  receipt := jsonb_build_object('residentUserId', owner_id, 'captureId', capture_id, 'analysisId', analysis_id,
    'imageSha256', repeat('a', 64), 'additionalImageSha256', repeat('b', 64),
    'mediaType', 'image/jpeg', 'summary', 'Screwdriver', 'itemsSeen', '[]'::jsonb,
    'model', 'fixture', 'residentDescription', 'Flathead',
    'identification', jsonb_build_object('recoverableObject', true, 'confidence', 0.89),
    'valuationStatus', 'unavailable');
  insert into storage.objects(bucket_id, name) values ('collection-evidence', base_path || '.jpg');
  begin
    perform public.resident_collection_commit_item_release(owner_id, collection_id, capture_id, 0, receipt);
    raise exception 'Missing supplemental evidence was accepted.';
  exception when invalid_parameter_value then null; end;
  insert into storage.objects(bucket_id, name) values ('collection-evidence', base_path || '-additional.jpg');
  begin
    perform public.resident_collection_commit_item_release(owner_id, collection_id, capture_id, 0,
      receipt || '{"estimatedValueHigh":134}'::jsonb);
    raise exception 'Unvalued item gained an unsupported valuation.';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.resident_collection_commit_item_release(owner_id, collection_id, capture_id, 0,
      receipt || '{"identification":{"recoverableObject":false}}'::jsonb);
    raise exception 'Rejected capture was recorded.';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.resident_collection_commit_item_release(other_id, collection_id, capture_id, 0, receipt);
    raise exception 'Cross-Resident inventory write succeeded.';
  exception when insufficient_privilege then null; end;
  result := public.resident_collection_commit_item_release(owner_id, collection_id, capture_id, 0, receipt);
  if (result->>'itemCount')::int is distinct from 1 or (result->>'version')::int is distinct from 1
    or result->>'estimatedResidentDollars' is not null or (result->>'meetsMinimumOffer')::boolean is distinct from false
    or result#>>'{items,0,valuationStatus}' is distinct from 'unavailable'
    or result#>>'{items,0,evidenceStatus}' is distinct from 'attached'
    or result#>>'{items,0,additionalEvidenceObjectPath}' is distinct from base_path || '-additional.jpg'
    or not exists (select 1 from public.scan_capture_analyses a
      where a.capture_id = test_case.capture_id and a.analysis->>'residentDescription' = 'Flathead') then
    raise exception 'Unvalued evidence or projection is incorrect: %', result;
  end if;
  if public.resident_collection_commit_item_release(owner_id, collection_id, capture_id, 0, receipt) <> result then
    raise exception 'Retry with the original version returned a different result.';
  end if;
  begin
    perform public.resident_collection_prepare_asset(owner_id, collection_id, replay_capture, 1, gen_random_uuid(), repeat('b',64));
    raise exception 'Supplemental photo was reusable as a second asset.';
  exception when unique_violation then null; end;
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  result := public.resident_collection_open_release(false);
  if result->>'itemCount' is distinct from '1' or result->>'estimatedResidentDollars' is not null
    or result->>'collectionId' is distinct from collection_id::text
    or public.resident_collection_history()#>>'{0,estimatedResidentDollars}' is not null then
    raise exception 'Reload or history did not preserve the inventory.';
  end if;
  begin
    perform public.resident_collection_lock_release(collection_id, 1, gen_random_uuid(), gen_random_uuid());
    raise exception 'An unvalued collection became eligible to lock.';
  exception when invalid_parameter_value then
    if sqlerrm <> 'Estimated Resident offer must reach $40.00.' then raise; end if;
  end;
end $$;
select 'unvalued inventory, ownership, supplemental evidence, replay, refresh, history and threshold passed' as result;
rollback;
