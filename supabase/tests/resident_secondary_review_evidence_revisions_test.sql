begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  collection_id uuid;
  capture uuid := gen_random_uuid();
  original_analysis uuid := gen_random_uuid();
  saved_analysis uuid := gen_random_uuid();
  primary_hash text := repeat('a',64);
  newer_hash text := repeat('b',64);
  saved_hash text := repeat('c',64);
  base_path text;
  inventory_path text;
  original_receipt jsonb;
  newer jsonb;
  saved jsonb;
  leased jsonb;
  original_revision uuid;
  activity jsonb;
begin
  if has_table_privilege('authenticated','public.resident_secondary_review_evidence_history','select')
    or has_function_privilege('authenticated','public.resident_claim_secondary_review_target(uuid)','execute') then
    raise exception 'Private history or worker access was exposed.';
  end if;
  insert into auth.users(id) values(owner_id),(other_id);
  insert into public.residents(user_id,wallet_id) values(owner_id,owner_id::text) on conflict (user_id) do nothing;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  collection_id := (public.resident_collection_open_release(false)->>'collectionId')::uuid;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  base_path:=owner_id||'/'||collection_id||'/review/';
  inventory_path:=owner_id||'/'||collection_id||'/'||capture||'/'||saved_analysis;
  insert into storage.objects(bucket_id,name) values
    ('collection-evidence',base_path||primary_hash||'.jpg'),('collection-evidence',base_path||newer_hash||'.jpg'),
    ('collection-evidence',inventory_path||'.jpg'),('collection-evidence',inventory_path||'-additional.jpg');
  original_receipt:=jsonb_build_object('residentUserId',owner_id,'collectionId',collection_id,'captureId',capture,
    'analysisId',original_analysis,'imageSha256',primary_hash,'issuedAt',1790000000001,'captureProtocol','resident_camera_v1',
    'mediaType','image/jpeg','summary','DVD writer fixture','itemsSeen','[]'::jsonb,'valuationStatus','unavailable',
    'identification','{"evidenceOrigin":"camera_scene","recoverableObject":true,"confidence":0.9,"acquisition":{"inventoryAllowed":true}}'::jsonb);
  perform public.resident_queue_secondary_review(owner_id,collection_id,original_receipt,array['uncertain_identity']);
  leased:=public.resident_claim_secondary_review_target(capture);
  original_revision:=(leased->>'evidence_revision')::uuid;
  if leased->>'attempts' is distinct from '1' or public.resident_claim_secondary_review_target(capture) is not null then
    raise exception 'The controlled job was claimed more than once.';
  end if;
  newer:=original_receipt||jsonb_build_object('additionalImageSha256',newer_hash,'issuedAt',1790000000002,'analysisId',gen_random_uuid());
  begin
    perform public.resident_queue_secondary_review(other_id,collection_id,newer,array['valuation_pending']);
    raise exception 'Cross-owner receipt was accepted.';
  exception when insufficient_privilege then null; end;
  perform public.resident_queue_secondary_review(owner_id,collection_id,newer,array['valuation_pending']);
  if public.resident_finish_secondary_review(capture,(leased->>'lease_id')::uuid,'{"outcome":"complete"}',false)
    or not exists (select 1 from public.resident_secondary_review_evidence_history h where h.revision=original_revision and h.receipt=original_receipt) then
    raise exception 'Superseded lease wrote a result or original evidence was lost.';
  end if;
  perform public.resident_queue_secondary_review(owner_id,collection_id,newer,array['valuation_pending']);
  perform public.resident_queue_secondary_review(owner_id,collection_id,original_receipt,array['uncertain_identity']);
  if (select count(*) from public.resident_secondary_review_evidence_history h where h.capture_id=capture) <> 1 then
    raise exception 'Older or duplicate receipts changed the active revision.';
  end if;
  leased:=public.resident_claim_secondary_review_target(capture);
  if leased#>>'{primary_receipt,additionalImageSha256}' is distinct from newer_hash then
    raise exception 'Worker did not get the newest queued camera evidence.';
  end if;

  saved:=original_receipt||jsonb_build_object('additionalImageSha256',saved_hash,'issuedAt',1790000000003,'analysisId',saved_analysis);
  perform public.resident_collection_commit_item_release(owner_id,collection_id,capture,0,saved);
  if public.resident_finish_secondary_review(capture,(leased->>'lease_id')::uuid,'{"outcome":"complete"}',false) then
    raise exception 'Saving newer canonical evidence did not revoke the lease.';
  end if;
  leased:=public.resident_claim_secondary_review_target(capture);
  if leased#>>'{primary_receipt,additionalEvidenceObjectPath}' is distinct from inventory_path||'-additional.jpg'
    or leased#>>'{primary_receipt,additionalImageSha256}' is distinct from saved_hash
    or (select count(*) from public.resident_secondary_review_evidence_history h where h.capture_id=capture) <> 2 then
    raise exception 'Canonical-only supplemental evidence was not linked and versioned.';
  end if;
  if not public.resident_finish_secondary_review(capture,(leased->>'lease_id')::uuid,
    '{"outcome":"complete","residentOutcome":"valuation_pending","commercial":{"state":"insufficient_evidence","source":"private-test"}}',false)
    or public.resident_finish_secondary_review(capture,(leased->>'lease_id')::uuid,'{"outcome":"complete"}',false) then
    raise exception 'Worker completion was not one-time.';
  end if;
  activity:=public.resident_review_activity(owner_id,collection_id)->0;
  if activity->>'outcome' is distinct from 'valuation_pending' or activity->>'unread' is distinct from 'true'
    or activity::text like '%private-test%' or public.resident_review_activity(other_id,collection_id) <> '[]'::jsonb then
    raise exception 'Resident notification was missing or exposed private data.';
  end if;
  if public.resident_collection_release_gross(collection_id)<>0 then
    raise exception 'Review changed the approved collection economics.';
  end if;
end $$;
select 'revision history, ownership, canonical handoff, stale leases, duplicate completion and private Resident notifications passed' as result;
rollback;
