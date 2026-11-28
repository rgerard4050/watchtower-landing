-- Isolated, rollback-only transaction. All images and prices are test fixtures.
begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  operator_id uuid := gen_random_uuid();
  collection_id uuid;
  capture_id uuid := gen_random_uuid();
  analysis_id uuid := gen_random_uuid();
  approval_id uuid := gen_random_uuid();
  receipt jsonb;
  result jsonb;
begin
  insert into auth.users(id) values (owner_id), (operator_id);
  insert into public.residents(user_id,wallet_id) values (owner_id,owner_id::text) on conflict (user_id) do nothing;
  insert into public.operators(id) values (operator_id);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  result := public.resident_collection_open_release(false);
  collection_id := (result->>'collectionId')::uuid;
  if has_function_privilege('authenticated','public.resident_capture_approved_valuation(uuid,uuid,uuid,text,text)','execute')
    or has_table_privilege('service_role','public.resident_capture_valuation_inputs','insert,update,delete') then
    raise exception 'Approval evidence is exposed to unauthorized callers.';
  end if;
  insert into public.resident_capture_valuation_inputs(id,collection_id,capture_id,resident_user_id,image_sha256,approved_by,
    buyer_rate,measurement,recovery_costs,expires_at)
  values (approval_id,collection_id,capture_id,owner_id,repeat('a',64),operator_id,
    '{"sourceType":"confirmed_buyer_quote"}','{"weightBasis":"verified_scale"}','{}',now()+interval '1 hour');
  if public.resident_capture_approved_valuation(owner_id,collection_id,capture_id,repeat('b',64),null) is not null
    or public.resident_capture_approved_valuation(owner_id,collection_id,capture_id,repeat('a',64),repeat('b',64)) is not null
    or public.resident_capture_approved_valuation(owner_id,collection_id,capture_id,repeat('a',64),null)->>'id' is distinct from approval_id::text then
    raise exception 'Approval did not bind both evidence hashes.';
  end if;
  insert into storage.objects(bucket_id,name) values ('collection-evidence',owner_id||'/'||collection_id||'/'||capture_id||'/'||analysis_id||'.jpg');
  receipt := jsonb_build_object('residentUserId',owner_id,'captureId',capture_id,'analysisId',analysis_id,'imageSha256',repeat('a',64),
    'mediaType','image/jpeg','summary','Fixture copper','itemsSeen',jsonb_build_array('Copper'),'containsRecyclableMaterial',true,
    'valuationStatus','approved','estimatedValueLow',133.33,'estimatedValueHigh',133.33,
    'approvedAcquisition',jsonb_build_object('approvalId',approval_id));
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  result := public.resident_collection_commit_item_release(owner_id,collection_id,capture_id,0,receipt);
  if result->>'estimatedResidentDollars' is distinct from '40.00'
    or (result->>'meetsMinimumOffer')::boolean is distinct from true then
    raise exception 'Approved eligible amount did not reach $40: %', result;
  end if;
  begin
    update public.resident_capture_valuation_inputs set buyer_rate=buyer_rate||'{"pricePerLb":5}'::jsonb where id=approval_id;
    raise exception 'An existing approval was repriced in place.';
  exception when object_not_in_prerequisite_state then null; end;
  update public.resident_capture_valuation_inputs set revoked_at=now() where id=approval_id;
  if public.resident_capture_approved_valuation(owner_id,collection_id,capture_id,repeat('a',64),null) is not null
    or public.resident_collection_release_gross(collection_id) <> 0 then
    raise exception 'Revoked quote still contributes to the threshold.';
  end if;
  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  begin
    perform public.resident_collection_lock_release(collection_id,1,gen_random_uuid(),gen_random_uuid());
    raise exception 'A collection with a revoked quote locked.';
  exception when invalid_parameter_value then
    if sqlerrm <> 'Estimated Resident offer must reach $40.00.' then raise; end if;
  end;
end $$;
select 'approved eligibility, evidence binding, privileges, $40 boundary and revocation passed' as result;
rollback;
