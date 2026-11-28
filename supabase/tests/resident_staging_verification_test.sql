begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  operator_id uuid := gen_random_uuid();
  capture uuid := gen_random_uuid();
  analysis_id uuid := gen_random_uuid();
  final_photo uuid := gen_random_uuid();
  attempt uuid := gen_random_uuid();
  collection_id uuid;
  asset_id uuid;
  hash text := repeat('a',64);
  quote_id uuid := gen_random_uuid();
  photos jsonb;
  report jsonb;
  first_result jsonb;
  result jsonb;
begin
  if has_table_privilege('authenticated','public.resident_staging_verifications','select')
    or has_function_privilege('authenticated','public.resident_record_staging_verification(uuid,uuid,bigint,uuid,jsonb,jsonb)','execute') then
    raise exception 'Resident can read or write raw staging reports.';
  end if;
  insert into auth.users(id) values(owner_id),(operator_id);
  insert into public.residents(user_id,wallet_id) values(owner_id,owner_id::text) on conflict (user_id) do nothing;
  insert into public.operators(id) values(operator_id);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  collection_id := (public.resident_collection_open_release(false)->>'collectionId')::uuid;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  insert into storage.objects(bucket_id,name) values
    ('collection-evidence',owner_id||'/'||collection_id||'/'||capture||'/'||analysis_id||'.jpg'),
    ('collection-evidence',owner_id||'/'||collection_id||'/staging/'||final_photo||'.jpg');
  result := public.resident_collection_commit_item_release(owner_id,collection_id,capture,0,jsonb_build_object(
    'captureId',capture,'analysisId',analysis_id,'imageSha256',hash,'residentUserId',owner_id,
    'mediaType','image/jpeg','summary','Copper fixture','itemsSeen','[]'::jsonb,'valuationStatus','unavailable',
    'identification','{"recoverableObject":true,"confidence":0.9,"acquisition":{"inventoryAllowed":true}}'::jsonb));
  asset_id := (result#>>'{items,0,id}')::uuid;
  begin
    perform public.resident_staging_verification_context(owner_id,collection_id,1,null);
    raise exception 'Unvalued collection was permitted to stage.';
  exception when invalid_parameter_value then null; end;
  perform public.operator_record_saved_asset_quote(operator_id,asset_id,quote_id,1,150,'synthetic quote',
    jsonb_build_object('sourceType','confirmed_buyer_quote','verified',true,'active',true,'currency','USD','unit','lb',
      'pricePerLb',3,'tradeGrade','fixture','verifiedBy',operator_id,'expiresAt',now()+interval '1 hour','evidenceReference','TEST quote'),
    jsonb_build_object('weightBasis','verified_scale','weightLb',50,'nonPayablePercent',0,'tradeGrade','fixture',
      'verifiedBy',operator_id,'evidenceReference','TEST scale'),
    '{"evidenceReference":"TEST cost"}');
  if public.resident_staging_verification_context(owner_id,collection_id,2,attempt)#>>'{assets,0,originalHash}' is distinct from hash then
    raise exception 'Staging manifest did not bind the original record.';
  end if;
  begin
    perform public.resident_staging_verification_context(operator_id,collection_id,2,attempt);
    raise exception 'Cross-Resident staging read allowed.';
  exception when insufficient_privilege then null; end;
  photos := jsonb_build_array(jsonb_build_object('id',final_photo,'hash',repeat('b',64)));
  report := jsonb_build_object('phase','staging','visuallyMatched',false,'findings','[]'::jsonb,'items',
    jsonb_build_array(jsonb_build_object('assetId',asset_id,'outcome','additional_evidence_required','checkpointPhotoIds','[]'::jsonb)));
  perform public.resident_record_staging_verification(owner_id,collection_id,2,attempt,photos,report);
  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  begin
    perform public.resident_lock_verified_staging(collection_id,2,attempt,final_photo);
    raise exception 'Inconclusive report locked a collection.';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  attempt := gen_random_uuid();
  report := jsonb_build_object('phase','staging','visuallyMatched',true,'findings','[]'::jsonb,'items',
    jsonb_build_array(jsonb_build_object('assetId',asset_id,'outcome','matched','checkpointPhotoIds',jsonb_build_array(final_photo))));
  first_result := public.resident_record_staging_verification(owner_id,collection_id,2,attempt,photos,report);
  result := public.resident_record_staging_verification(owner_id,collection_id,2,attempt,photos,report);
  if first_result is distinct from result then raise exception 'Staging attempt replay changed result.'; end if;
  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  result := public.resident_lock_verified_staging(collection_id,2,attempt,final_photo);
  if result->>'status' is distinct from 'STAGED_LOCKED' or result->>'fundingReady' is distinct from 'false'
    or exists(select 1 from public.scans where id=(result->>'scanId')::uuid and bounty_status='open') then
    raise exception 'Matched staging is not locked and private.';
  end if;
  if public.resident_lock_verified_staging(collection_id,2,attempt,final_photo)->>'scanId' is distinct from result->>'scanId' then
    raise exception 'Verified lock retry changed the scan.';
  end if;
  begin
    update public.scans set bounty_status='open' where id=(result->>'scanId')::uuid;
    raise exception 'Unfunded verified scan could publish.';
  exception when object_not_in_prerequisite_state then
    if sqlerrm !~ 'funding' then raise; end if;
  end;
end $$;
select 'confirmed threshold, bound staging manifest, report retries, private lock and unfunded publication block passed' as result;
rollback;
