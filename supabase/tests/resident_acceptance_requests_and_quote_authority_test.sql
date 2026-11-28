-- Isolated fixture database only.
begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  operator_id uuid := gen_random_uuid();
  collection_id uuid;
  item_id uuid := gen_random_uuid();
  analysis_id uuid := gen_random_uuid();
  request_id uuid := gen_random_uuid();
  quote_id uuid := gen_random_uuid();
  hash text := repeat('a',64);
  photo text;
  receipt jsonb;
  first_result jsonb;
  result jsonb;
  rate jsonb;
  measurement jsonb;
  costs jsonb;
begin
  if has_function_privilege('authenticated','public.resident_submit_operator_request(uuid,uuid,uuid,text,text,uuid,jsonb)','execute')
    or has_function_privilege('authenticated','public.operator_record_saved_asset_quote(uuid,uuid,uuid,bigint,numeric,text,jsonb,jsonb,jsonb)','execute')
    or has_column_privilege('authenticated','public.scan_collection_items','summary','select')
    or has_column_privilege('authenticated','public.material_events','payload','select')
    or has_table_privilege('service_role','public.resident_operator_requests','insert,update,delete') then
    raise exception 'Private commands are exposed.';
  end if;
  insert into auth.users(id) values(owner_id),(operator_id);
  insert into public.operators(id) values(operator_id);
  insert into public.residents(user_id,wallet_id) values(owner_id,owner_id::text);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  collection_id := (public.resident_collection_open_release(false)->>'collectionId')::uuid;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  photo := owner_id||'/'||collection_id||'/'||item_id||'/'||analysis_id||'.jpg';
  insert into storage.objects(bucket_id,name) values('collection-evidence',photo);
  receipt := jsonb_build_object('residentUserId',owner_id,'captureId',item_id,'analysisId',analysis_id,
    'imageSha256',hash,'mediaType','image/jpeg','summary','Copper fixture','itemsSeen','[]'::jsonb,
    'valuationStatus','unavailable','identification','{"recoverableObject":true,"confidence":0.9,"acquisition":{"inventoryAllowed":true},"objectName":"Copper fixture","recoveryReason":"Private buyer price"}'::jsonb);
  result := public.resident_collection_commit_item_release(owner_id,collection_id,item_id,0,receipt);
  if result->>'meetsMinimumOffer' <> 'false' or result::text ~ 'Private buyer price' then
    raise exception 'Private data or unapproved amount in projection.';
  end if;
  first_result := public.resident_submit_operator_request(owner_id,collection_id,request_id,'collection_support','damaged',item_id,null);
  result := public.resident_submit_operator_request(owner_id,collection_id,gen_random_uuid(),'collection_support','damaged',item_id,null);
  if result is distinct from first_result or public.operator_list_resident_requests(operator_id)#>>'{0,display_path}' is distinct from photo then
    raise exception 'Support retry or evidence link is incorrect.';
  end if;
  begin
    perform public.resident_submit_operator_request(operator_id,collection_id,gen_random_uuid(),'collection_support','damaged',null,null);
    raise exception 'Cross-Resident request authorized.';
  exception when insufficient_privilege then null; end;
  begin
    perform public.operator_review_resident_request(owner_id,request_id,'resolved');
    raise exception 'Resident reviewed a request.';
  exception when insufficient_privilege then null; end;
  perform public.operator_review_resident_request(operator_id,request_id,'resolved');
  if public.resident_operator_request_status(owner_id,collection_id)#>>'{0,status}' <> 'resolved' then
    raise exception 'Resident status was not persisted.';
  end if;
  receipt := jsonb_build_object('captureId',gen_random_uuid(),'analysisId',gen_random_uuid(),
    'imageSha256',repeat('b',64),'additionalImageSha256',repeat('c',64),'summary','Held fixture');
  insert into storage.objects(bucket_id,name) values('collection-evidence',owner_id||'/'||collection_id||'/review/'||repeat('b',64)||'.jpg');
  begin
    perform public.resident_submit_operator_request(owner_id,collection_id,gen_random_uuid(),'handling_review','handling_hold',null,receipt);
    raise exception 'Incomplete review evidence accepted.';
  exception when invalid_parameter_value then null; end;
  insert into storage.objects(bucket_id,name) values('collection-evidence',owner_id||'/'||collection_id||'/review/'||repeat('c',64)||'.jpg');
  first_result := public.resident_submit_operator_request(owner_id,collection_id,gen_random_uuid(),'handling_review','handling_hold',null,receipt);
  result := public.resident_submit_operator_request(owner_id,collection_id,gen_random_uuid(),'handling_review','handling_hold',null,
    receipt||jsonb_build_object('captureId',gen_random_uuid()));
  if result is distinct from first_result or (select count(*) from public.scan_collection_items where id=item_id) <> 1 then
    raise exception 'Handling request duplicated or created inventory.';
  end if;

  rate := jsonb_build_object('sourceType','confirmed_buyer_quote','verified',true,'active',true,'currency','USD','unit','lb',
    'pricePerLb',3,'tradeGrade','fixture','verifiedBy',operator_id,'expiresAt',now()+interval '1 hour','evidenceReference','TEST quote');
  measurement := jsonb_build_object('weightBasis','verified_scale','weightLb',50,'nonPayablePercent',0,'tradeGrade','fixture',
    'verifiedBy',operator_id,'evidenceReference','TEST scale receipt');
  costs := jsonb_build_object('evidenceReference','TEST cost worksheet');
  begin
    perform public.operator_record_saved_asset_quote(operator_id,item_id,quote_id,1,160,'fixture review',rate,measurement,costs);
    raise exception 'Unverified value was accepted.';
  exception when invalid_parameter_value then null; end;
  if exists (select 1 from public.resident_capture_valuation_inputs where id=quote_id) then
    raise exception 'A rejected quote persisted.';
  end if;
  first_result := public.operator_record_saved_asset_quote(operator_id,item_id,quote_id,1,150,'fixture review',rate,measurement,costs);
  result := public.operator_record_saved_asset_quote(operator_id,item_id,quote_id,1,150,'fixture review',rate,measurement,costs);
  if result is distinct from first_result or result->>'estimated_gross_usd' is distinct from '150.00' then
    raise exception 'Quote retry duplicated or revalued the sale.';
  end if;
  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  result := public.resident_collection_history()->0;
  if result->>'status' is distinct from 'open' or result->>'estimatedResidentDollars' is distinct from '45.00'
    or result->>'meetsMinimumOffer' is distinct from 'true' then
    raise exception 'History display or confirmed threshold is incorrect.';
  end if;
end $$;
select 'Resident requests, evidence, repeat handling, Operator isolation, atomic quote, history privacy and $40 boundary passed' as result;
rollback;
