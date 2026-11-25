-- Run against an isolated canonical Slice 1 database. All fixtures roll back.
begin;
do $$
declare
  resident_user uuid := gen_random_uuid();
  other_user uuid := gen_random_uuid();
  bucket uuid;
  fresh_bucket uuid;
  capture uuid;
  analysis_id uuid;
  photo uuid := gen_random_uuid();
  lock_key uuid := gen_random_uuid();
  pickup_key uuid := gen_random_uuid();
  result jsonb;
  replay jsonb;
  scan uuid;
  amount numeric;
  saved_version bigint := 0;
  checks integer := 0;
begin
  insert into auth.users(id) values (resident_user), (other_user);
  insert into public.residents(user_id, wallet_id) values (resident_user, resident_user::text)
  on conflict (user_id) do nothing;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',resident_user,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub', resident_user::text, true);
  result := public.resident_collection_open_release(false);
  bucket := (result->>'collectionId')::uuid;
  if bucket is null or result->>'status' <> 'DRAFT' or
     public.resident_collection_open_release(false)->>'collectionId' is distinct from bucket::text then
    raise exception 'Initial creation/recovery failed: %', result;
  end if;
  checks := checks + 1;

  if has_function_privilege('authenticated','public.resident_collection_lock(uuid,bigint,uuid,uuid,text,boolean)','execute')
    or has_function_privilege('authenticated','public.resident_collection_commit_item_release(uuid,uuid,uuid,bigint,jsonb)','execute')
    or has_function_privilege('anon','public.resident_collection_lock_release(uuid,bigint,uuid,uuid)','execute')
    or has_table_privilege('authenticated','public.scan_offer_estimates_private','select')
    or has_any_column_privilege('authenticated','public.scans','insert,update') then
    raise exception 'Browser valuation bypass.';
  end if;
  checks := checks + 1;

  perform set_config('request.jwt.claims', jsonb_build_object('sub',other_user,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub', other_user::text,true);
  begin
    perform public.resident_collection_release_projection(bucket);
    raise exception 'Cross-Resident projection was authorized.';
  exception when insufficient_privilege then null; end;
  checks := checks + 1;

  foreach amount in array array[133.30::numeric,0.03::numeric] loop
    capture := gen_random_uuid();
    analysis_id := gen_random_uuid();
    insert into storage.objects(bucket_id,name) values (
      'collection-evidence', resident_user || '/' || bucket || '/' || capture || '/' || analysis_id || '.jpg'
    );
    perform set_config('request.jwt.claims', '{"role":"service_role"}',true);
    result := public.resident_collection_commit_item_release(resident_user,bucket,capture,saved_version,
      jsonb_build_object('residentUserId',resident_user,'captureId',capture,'analysisId',analysis_id,
        'imageSha256',repeat('a',64),'mediaType','image/jpeg','containsRecyclableMaterial',true,
        'model','fixture','summary','Copper','itemsSeen',jsonb_build_array('Copper'),
        'estimatedValueLow',amount,'estimatedValueHigh',amount));
    if (result->>'version')::bigint <> saved_version + 1
      or (result->>'itemCount')::bigint <> saved_version + 1 then
      raise exception 'Attached evidence did not commit atomically: %', result;
    end if;
    saved_version := saved_version + 1;
    checks := checks + 1;
    perform set_config('request.jwt.claims', jsonb_build_object('sub',resident_user,'role','authenticated')::text,true);
    perform set_config('request.jwt.claim.sub', resident_user::text,true);
    if amount = 133.30 then
      if (result->>'estimatedResidentDollars')::numeric <> 39.99 then raise exception 'Wrong $39.99 quote.'; end if;
      begin
        perform public.resident_collection_lock_release(bucket,saved_version,lock_key,photo);
        raise exception 'Below-minimum lock succeeded.';
      exception when invalid_parameter_value then
        if sqlerrm not like '%40.00%' then raise; end if;
      end;
      checks := checks + 1;
    end if;
  end loop;

  begin
    perform public.resident_collection_lock_release(bucket,saved_version,lock_key,photo);
    raise exception 'Missing-evidence lock succeeded.';
  exception when invalid_parameter_value then
    if sqlerrm not like '%evidence%' then raise; end if;
  end;
  checks := checks + 1;

  insert into storage.objects(bucket_id,name)
  values ('collection-evidence',resident_user || '/' || bucket || '/staging/' || photo || '.jpg');
  result := public.resident_collection_lock_release(bucket,saved_version,lock_key,photo);
  replay := public.resident_collection_lock_release(bucket,saved_version,lock_key,photo);
  scan := (result->>'scanId')::uuid;
  if scan is null or replay is distinct from result or result->>'status' <> 'STAGED_LOCKED'
    or (result->>'estimatedResidentDollars')::numeric <> 40
    or (result->>'fundingReady')::boolean or result->'routing'->>'action' <> 'OPERATOR_REVIEW'
    or (select count(*) from public.material_events where collection_id = bucket) <> 1 then
    raise exception 'Lock/replay or Operator review failed: %',result;
  end if;
  checks := checks + 1;
  if not exists (select 1 from public.scan_offer_estimates_private where scan_id = scan
    and estimated_total_high_usd = 133.33 and resident_offer_usd = 40 and driver_offer_usd = 13.33
    and watchtower_share_usd = 80)
    or exists (select 1 from public.scans where id = scan and (accepted_value is not null or bounty_status is not null)) then
    raise exception 'Allocation or advisory-only funding semantics failed.';
  end if;
  checks := checks + 1;

  -- Simulate routing approval inside the fixture so the actual transition hits the funding guard.
  update public.material_events set routing_action='REQUEST_PICKUP' where collection_id = bucket;
  begin
    perform public.resident_collection_request_pickup_v1(bucket,29.1,-82.1,10,pickup_key,
      resident_user || '/' || bucket || '/' || pickup_key || '.jpg');
    raise exception 'Unfunded publication succeeded.';
  exception when object_not_in_prerequisite_state then
    if sqlerrm not like '%funding%' then raise; end if;
  end;
  if exists (select 1 from public.jobs where scan_id = scan)
    or exists (select 1 from public.scan_collections where id = bucket and pickup_idempotency_key is not null) then
    raise exception 'Funding rejection left a partial transition.';
  end if;
  checks := checks + 1;

  result := public.resident_collection_open_release(true);
  fresh_bucket := (result->>'collectionId')::uuid;
  if fresh_bucket is null or fresh_bucket = bucket or
    public.resident_collection_open_release(true)->>'collectionId' is distinct from fresh_bucket::text
    or public.resident_collection_open_release(false)->>'collectionId' is distinct from fresh_bucket::text
    or not exists (select 1 from public.scan_collections where id = bucket and status = 'STAGED_LOCKED') then
    raise exception 'Start-new did not preserve and recover the correct collection.';
  end if;
  checks := checks + 1;
  perform set_config('watchtower.release_test_count', checks::text, true);
end $$;
select current_setting('watchtower.release_test_count')::integer as checks_passed;
rollback;
