begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  operator_id uuid := gen_random_uuid();
  collection_id uuid;
  capture uuid := gen_random_uuid();
  held_capture uuid := gen_random_uuid();
  photo_hash text := repeat('a',64);
  followup_hash text := repeat('b',64);
  held_hash text := repeat('c',64);
  prefix text;
  receipt jsonb;
  leased jsonb;
  activity jsonb;
  previous_revision text;
  operator_request uuid;
begin
  if has_table_privilege('authenticated','public.resident_secondary_reviews','select')
    or has_function_privilege('authenticated','public.resident_claim_secondary_review()','execute')
    or has_function_privilege('anon','public.resident_review_activity(uuid,uuid)','execute') then
    raise exception 'Secondary review is accessible to a browser role.';
  end if;
  insert into auth.users(id) values(owner_id),(operator_id);
  insert into public.residents(user_id,wallet_id) values(owner_id,owner_id::text) on conflict (user_id) do nothing;
  insert into public.operators(id) values(operator_id);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  collection_id := (public.resident_collection_open_release(false)->>'collectionId')::uuid;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  prefix := owner_id||'/'||collection_id||'/review/';
  insert into storage.objects(bucket_id,name) values
    ('collection-evidence',prefix||photo_hash||'.jpg'),('collection-evidence',prefix||followup_hash||'.jpg'),
    ('collection-evidence',prefix||held_hash||'.jpg');
  receipt := jsonb_build_object('collectionId',collection_id,'residentUserId',owner_id,'captureId',capture,
    'analysisId',gen_random_uuid(),'imageSha256',photo_hash,'captureProtocol','resident_camera_v1','summary','Copper fixture');
  perform public.resident_queue_secondary_review(owner_id,collection_id,receipt,array['uncertain_identity']);
  perform public.resident_queue_secondary_review(owner_id,collection_id,receipt,array['uncertain_identity']);
  if public.resident_queue_secondary_review(owner_id,collection_id,
    receipt||jsonb_build_object('captureId',gen_random_uuid()),array['uncertain_identity']) is distinct from capture then
    raise exception 'An exact photo replay created a separate review.';
  end if;
  leased := public.resident_claim_secondary_review();
  if leased->>'capture_id' is distinct from capture::text or public.resident_claim_secondary_review() is not null then
    raise exception 'Duplicate job or overlapping claim.';
  end if;
  if public.resident_finish_secondary_review(capture,gen_random_uuid(),'{"outcome":"complete"}',false) then
    raise exception 'Stale worker changed the review.';
  end if;
  activity := public.resident_review_activity(owner_id,collection_id)->0;
  previous_revision := activity->>'revision';
  perform public.resident_finish_secondary_review(capture,(leased->>'lease_id')::uuid,
    '{"outcome":"needs_photo","instruction":"manufacturer_label","privatePrice":100}',false);
  activity := public.resident_review_activity(owner_id,collection_id)->0;
  if activity->>'instruction' is distinct from 'manufacturer_label' or activity::text like '%privatePrice%'
    or public.resident_ack_review_activity(owner_id,capture,'secondary',previous_revision)
    or public.resident_review_activity(operator_id,collection_id) <> '[]'::jsonb then
    raise exception 'Activity leaked or an old acknowledgment consumed a new update.';
  end if;
  begin
    perform public.resident_attach_secondary_evidence(operator_id,capture,followup_hash);
    raise exception 'Another account attached evidence.';
  exception when insufficient_privilege then null; end;
  perform public.resident_attach_secondary_evidence(owner_id,capture,followup_hash);
  perform public.resident_attach_secondary_evidence(owner_id,capture,followup_hash);
  leased := public.resident_claim_secondary_review();
  if leased->>'followup_sha256' is distinct from followup_hash or leased->>'capture_id' is distinct from capture::text then
    raise exception 'Additional evidence became detached from the original capture.';
  end if;
  perform public.resident_finish_secondary_review(capture,(leased->>'lease_id')::uuid,
    '{"outcome":"complete","residentOutcome":"valuation_pending"}',false);
  activity := public.resident_review_activity(owner_id,collection_id)->0;
  if activity->>'outcome' is distinct from 'valuation_pending'
    or not public.resident_ack_review_activity(owner_id,capture,'secondary',activity->>'revision') then
    raise exception 'Final decision or unread state not persisted.';
  end if;
  if (public.resident_review_activity(owner_id,collection_id)->0->>'unread')::boolean then
    raise exception 'Read receipt did not persist.';
  end if;

  receipt := receipt||jsonb_build_object('captureId',held_capture,'imageSha256',held_hash,'analysisId',gen_random_uuid());
  perform public.resident_queue_secondary_review(owner_id,collection_id,receipt,array['handling_hold']);
  for attempt in 1..3 loop
    leased := public.resident_claim_secondary_review();
    if leased->>'attempts' is distinct from attempt::text then raise exception 'Claim did not advance attempt counter.'; end if;
    perform public.resident_finish_secondary_review(held_capture,(leased->>'lease_id')::uuid,'{"outcome":"exception"}',true);
    update public.resident_secondary_reviews set available_at=now() where capture_id=held_capture;
  end loop;
  select operator_request_id into operator_request from public.resident_secondary_reviews where capture_id=held_capture and status='exception';
  if operator_request is null or public.resident_claim_secondary_review() is not null then
    raise exception 'Failed handling review did not reach the exception queue after three attempts.';
  end if;
  begin
    perform public.operator_resolve_resident_request(owner_id,operator_request,'do_not_move');
    raise exception 'Resident resolved an Operator exception.';
  exception when insufficient_privilege then null; end;
  perform public.operator_resolve_resident_request(operator_id,operator_request,'do_not_move');
  if not (public.resident_review_activity(owner_id,collection_id) @> jsonb_build_array(
    jsonb_build_object('id',operator_request,'status','resolved','outcome','do_not_move'))) then
    raise exception 'Operator outcome did not return to Resident.';
  end if;
  if public.resident_collection_release_gross(collection_id) <> 0 then
    raise exception 'Review changed approved collection economics.';
  end if;
end $$;
select 'secondary review deduplication, leased retries, evidence binding, unread state, privacy, escalation and economics passed' as result;
rollback;
