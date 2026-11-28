-- Isolated database only. Prices and evidence are fixtures.
begin;
do $$
<<fixture>>
declare
  owner_id uuid := gen_random_uuid();
  reviewer_id uuid := gen_random_uuid();
  collection_id uuid;
  capture_id uuid := gen_random_uuid();
  analysis_id uuid := gen_random_uuid();
  approval_id uuid := gen_random_uuid();
  request_id uuid := gen_random_uuid();
  second_capture uuid := gen_random_uuid();
  second_analysis uuid := gen_random_uuid();
  base_path text;
  receipt jsonb;
  prior_receipt jsonb;
  before_item jsonb;
  result jsonb;
  audit jsonb;
  batch jsonb := '[{"sourceType":"import_candidate","verified":false,"active":false}]';
  offer_count bigint := (select count(*) from public.scan_offer_estimates_private);
begin
  insert into auth.users(id) values (owner_id),(reviewer_id);
  insert into public.residents(user_id,wallet_id) values (owner_id,owner_id::text);
  insert into public.operators(id) values (reviewer_id);
  perform set_config('request.jwt.claim.sub', owner_id::text,true);
  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  collection_id := (public.resident_collection_open_release(false)->>'collectionId')::uuid;
  if has_function_privilege('authenticated','public.operator_apply_saved_asset_valuation(uuid,uuid,uuid,bigint,uuid,numeric,text)','execute')
    or has_function_privilege('anon','public.operator_saved_asset_valuation_context(uuid,uuid)','execute')
    or has_table_privilege('service_role','public.buyer_rate_import_batches','insert,update,delete')
    or has_table_privilege('service_role','public.resident_asset_revaluation_audit','insert,update,delete') then
    raise exception 'Private valuation privileges are too broad.';
  end if;
  begin
    perform public.operator_saved_asset_valuation_context(reviewer_id,capture_id);
    raise exception 'An authenticated browser reached the private RPC.';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  begin
    perform public.operator_record_buyer_rate_import(owner_id,repeat('f',64),'manual_quote','fixture quote','fixture access',batch);
    raise exception 'A Resident recorded a rate batch.';
  exception when insufficient_privilege then null; end;
  result := public.operator_record_buyer_rate_import(reviewer_id,repeat('f',64),'manual_quote','fixture quote','fixture access',batch);
  if result is distinct from public.operator_record_buyer_rate_import(reviewer_id,repeat('f',64),'manual_quote','fixture quote','fixture access',batch)
    or (select count(*) from public.buyer_rate_import_batches where fingerprint = repeat('f',64)) <> 1 then
    raise exception 'A batch retry duplicated the candidate.';
  end if;
  begin
    perform public.operator_record_buyer_rate_import(reviewer_id,repeat('e',64),'manual_quote','fixture quote','fixture access','[{"active":true}]');
    raise exception 'The import RPC accepted an active rate.';
  exception when invalid_parameter_value then null; end;

  base_path := owner_id || '/' || collection_id || '/' || capture_id || '/' || analysis_id;
  insert into storage.objects(bucket_id,name) values ('collection-evidence',base_path||'.jpg'),('collection-evidence',base_path||'-additional.jpg');
  receipt := jsonb_build_object('residentUserId',owner_id,'captureId',capture_id,'analysisId',analysis_id,
    'imageSha256',repeat('a',64),'additionalImageSha256',repeat('b',64),'mediaType','image/jpeg',
    'summary','Copper pipe fixture','itemsSeen','[]'::jsonb,'valuationStatus','unavailable',
    'identification','{"recoverableObject":true,"confidence":0.9,"acquisition":{"inventoryAllowed":true}}'::jsonb);
  result := public.resident_collection_commit_item_release(owner_id,collection_id,capture_id,0,receipt);
  if result->>'estimatedResidentDollars' is not null or result->>'meetsMinimumOffer' <> 'false' then
    raise exception 'The unvalued asset affected the threshold.';
  end if;
  select to_jsonb(i) into before_item from public.scan_collection_items i where id = capture_id;
  select a.analysis into prior_receipt from public.scan_capture_analyses a where a.capture_id = fixture.capture_id;
  insert into public.resident_capture_valuation_inputs(id,collection_id,capture_id,resident_user_id,image_sha256,additional_image_sha256,
    approved_by,buyer_rate,measurement,recovery_costs,expires_at)
  values (approval_id,collection_id,capture_id,owner_id,repeat('a',64),repeat('c',64),reviewer_id,
    '{"sourceType":"confirmed_buyer_quote","verified":true,"active":true,"currency":"USD","unit":"lb","pricePerLb":2,"tradeGrade":"copper"}',
    '{"weightBasis":"verified_scale","weightLb":100,"nonPayablePercent":25,"tradeGrade":"copper"}','{}',now()+interval '1 hour');
  if public.operator_saved_asset_valuation_context(reviewer_id,capture_id)->>'approval' is not null then
    raise exception 'A quote for different supplemental evidence reached the preview.';
  end if;
  begin
    perform public.operator_apply_saved_asset_valuation(reviewer_id,capture_id,approval_id,1,request_id,150,'Reviewed scale receipt');
    raise exception 'A quote tied to another photograph was applied.';
  exception when object_not_in_prerequisite_state then null; end;
  update public.resident_capture_valuation_inputs v set revoked_at = now() where id = approval_id;
  insert into public.resident_capture_valuation_inputs(collection_id,capture_id,resident_user_id,image_sha256,additional_image_sha256,
    approved_by,buyer_rate,measurement,recovery_costs,expires_at)
  select v.collection_id,v.capture_id,v.resident_user_id,v.image_sha256,repeat('b',64),v.approved_by,
    v.buyer_rate,v.measurement,v.recovery_costs,v.expires_at from public.resident_capture_valuation_inputs v where v.id = approval_id
  returning id into approval_id;
  begin
    perform public.operator_apply_saved_asset_valuation(reviewer_id,capture_id,approval_id,0,request_id,150,'Reviewed scale receipt');
    raise exception 'A stale version was applied.';
  exception when serialization_failure then null; end;
  begin
    perform public.operator_apply_saved_asset_valuation(reviewer_id,capture_id,approval_id,1,request_id,999,'Reviewed scale receipt');
    raise exception 'A caller supplied gross was accepted.';
  exception when invalid_parameter_value then null; end;
  audit := public.operator_apply_saved_asset_valuation(reviewer_id,capture_id,approval_id,1,request_id,150,'Reviewed scale receipt');
  result := public.resident_collection_open_release(false);
  if audit->>'estimated_gross_usd' <> '150.00' or audit->>'original_analysis_id' <> analysis_id::text
    or result->>'estimatedResidentDollars' <> '45.00' or result->>'meetsMinimumOffer' <> 'true'
    or result->>'version' <> '2' or result->>'status' <> 'READY_TO_STAGE' then
    raise exception 'Unexpected audited pricing or open collection: %, %', audit, result;
  end if;
  if (select to_jsonb(i) from public.scan_collection_items i where id = capture_id)
      - array['estimated_value_low','estimated_value_high','estimated_resident_dollars']
    is distinct from before_item - array['estimated_value_low','estimated_value_high','estimated_resident_dollars']
    or (select a.analysis - array['valuationStatus','estimatedValueLow','estimatedValueHigh','approvedAcquisition','identification']
      from public.scan_capture_analyses a where a.capture_id = fixture.capture_id) is distinct from
    prior_receipt - array['valuationStatus','estimatedValueLow','estimatedValueHigh','approvedAcquisition','identification']
    or (select count(*) from public.scan_offer_estimates_private) <> offer_count then
    raise exception 'Revaluation changed captured evidence, XP, or a locked offer.';
  end if;
  -- A separate eligible asset must not make the revoked estimate reappear in history.
  insert into storage.objects(bucket_id,name) values (
    'collection-evidence',owner_id||'/'||collection_id||'/'||second_capture||'/'||second_analysis||'.jpg');
  perform public.resident_collection_commit_item_release(owner_id,collection_id,second_capture,2,
    (receipt - 'additionalImageSha256') || jsonb_build_object('captureId',second_capture,'analysisId',second_analysis,
    'imageSha256',repeat('d',64),'itemsSeen','["fixture copper"]'::jsonb,'valuationStatus','approved','containsRecyclableMaterial',true,
    'estimatedValueLow',25,'estimatedValueHigh',25));
  update public.resident_capture_valuation_inputs v set revoked_at = now() where id = approval_id;
  result := public.resident_collection_release_projection(collection_id);
  if result->>'estimatedResidentDollars' <> '7.50' or result->>'meetsMinimumOffer' <> 'false'
    or not exists (select 1 from jsonb_array_elements(result->'items') j
      where j->>'id' = capture_id::text and j->>'valuationStatus' = 'unavailable' and j->>'estimatedResidentDollars' is null)
    or public.operator_apply_saved_asset_valuation(reviewer_id,capture_id,approval_id,1,request_id,150,'Reviewed scale receipt') is distinct from audit
    or (select count(*) from public.resident_asset_revaluation_audit a where a.item_id = capture_id) <> 1 then
    raise exception 'Revocation or replay changed the financial audit.';
  end if;
  begin
    perform public.operator_apply_saved_asset_valuation(reviewer_id,capture_id,approval_id,1,request_id,150,'Different reason');
    raise exception 'An idempotency key was reused with different data.';
  exception when unique_violation then null; end;
end $$;
select 'buyer import retry, authorization, evidence binding, guarded revaluation, threshold and audit replay passed' as result;
rollback;
