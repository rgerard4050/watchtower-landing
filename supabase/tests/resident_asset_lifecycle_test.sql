-- Isolated fixture database only. This file intentionally uses plain SQL assertions
-- and is not dependent on pgTAP or a database extension.
begin;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_above_owner uuid := gen_random_uuid();
  v_pickup_owner uuid := gen_random_uuid();
  v_operator uuid := gen_random_uuid();
  v_driver uuid := gen_random_uuid();
  v_below_collection uuid := gen_random_uuid();
  v_exact_collection uuid := gen_random_uuid();
  v_above_collection uuid := gen_random_uuid();
  v_pickup_collection uuid := gen_random_uuid();
  v_below_item uuid := gen_random_uuid();
  v_exact_item uuid := gen_random_uuid();
  v_above_item uuid := gen_random_uuid();
  v_pickup_item uuid := gen_random_uuid();
  v_unvalued_item uuid := gen_random_uuid();
  v_below_capture uuid := gen_random_uuid();
  v_exact_capture uuid := gen_random_uuid();
  v_above_capture uuid := gen_random_uuid();
  v_pickup_capture uuid := gen_random_uuid();
  v_unvalued_capture uuid := gen_random_uuid();
  v_below_analysis uuid := gen_random_uuid();
  v_exact_analysis uuid := gen_random_uuid();
  v_above_analysis uuid := gen_random_uuid();
  v_pickup_analysis uuid := gen_random_uuid();
  v_unvalued_analysis uuid := gen_random_uuid();
  v_below_approval uuid := gen_random_uuid();
  v_exact_approval uuid := gen_random_uuid();
  v_above_approval uuid := gen_random_uuid();
  v_expired_approval uuid := gen_random_uuid();
  v_pickup_approval uuid := gen_random_uuid();
  v_scan uuid := gen_random_uuid();
  v_attempt uuid := gen_random_uuid();
  v_staging_capture uuid := gen_random_uuid();
  v_wide uuid := gen_random_uuid();
  v_detail uuid := gen_random_uuid();
  v_valid_wide_hash text := repeat('1',64);
  v_valid_detail_hash text := repeat('2',64);
  v_authorization uuid := gen_random_uuid();
  v_active_load uuid;
  v_transfer_key uuid := gen_random_uuid();
  v_transfer jsonb;
  v_job bigint;
  v_hash text := repeat('a',64);
  v_projection jsonb;
  v_captures jsonb;
  v_verified jsonb := '{"verified":true,"visually_distinct":true}';
  v_bad_pickup_report jsonb;
begin
  insert into auth.users(id) values(v_owner),(v_other),(v_above_owner),(v_pickup_owner),(v_operator),(v_driver);
  insert into public.operators(id) values(v_operator);
  insert into public.drivers(user_id,verification_status) values(v_driver,'verified'),(v_other,'verified');

  insert into public.scan_collections(id,resident_id,resident_user_id,status,version,item_count)
  select f.collection_id,r.id,f.owner_id,'READY_TO_STAGE',1,f.item_count
  from (values (v_below_collection,v_owner,1),(v_exact_collection,v_other,1),
    (v_above_collection,v_above_owner,2),(v_pickup_collection,v_pickup_owner,1)) f(collection_id,owner_id,item_count)
  join public.residents r on r.user_id=f.owner_id;

  insert into public.scan_collection_items(
    id,collection_id,client_item_id,status,analysis_id,summary,normalized_materials,
    estimated_value_low,estimated_value_high,estimated_resident_dollars,estimated_wtwr,
    confidence,review_state,evidence_status,evidence_id,evidence_object_path)
  select f.item_id,f.collection_id,f.capture_id,'accepted',f.analysis_id,f.label,'["copper"]'::jsonb,
    f.gross,f.gross,round(f.gross*0.30,2),0,0.9,
    case when f.collection_id=v_pickup_collection then 'proposed' else 'verified' end,
    'attached',f.analysis_id,
    format('%s/%s/%s/%s.jpg',f.owner_id,f.collection_id,f.item_id,f.analysis_id)
  from (values
    (v_below_item,v_below_collection,v_below_capture,v_below_analysis,v_owner,'Below fixture',133.31::numeric),
    (v_exact_item,v_exact_collection,v_exact_capture,v_exact_analysis,v_other,'Exact fixture',133.33),
    (v_above_item,v_above_collection,v_above_capture,v_above_analysis,v_above_owner,'Above fixture',200),
    (v_unvalued_item,v_above_collection,v_unvalued_capture,v_unvalued_analysis,v_above_owner,'Unvalued fixture',null),
    (v_pickup_item,v_pickup_collection,v_pickup_capture,v_pickup_analysis,v_pickup_owner,'Pickup fixture',133.34)
  ) f(item_id,collection_id,capture_id,analysis_id,owner_id,label,gross);

  insert into storage.objects(bucket_id,name)
  select 'collection-evidence',evidence_object_path from public.scan_collection_items
  where id in (v_below_item,v_exact_item,v_above_item,v_unvalued_item,v_pickup_item);

  insert into public.scan_capture_analyses(
    capture_id,resident_user_id,status,analysis,lease_expires_at,completed_at)
  values
    (v_below_capture,v_owner,'ANALYZED',jsonb_build_object('residentUserId',v_owner,'analysisId',v_below_analysis,'imageSha256',v_hash,'valuationStatus','approved','identification',jsonb_build_object('objectName','Below fixture')),now()+interval '1 hour',now()),
    (v_exact_capture,v_other,'ANALYZED',jsonb_build_object('residentUserId',v_other,'analysisId',v_exact_analysis,'imageSha256',v_hash,'valuationStatus','approved','identification',jsonb_build_object('objectName','Exact fixture')),now()+interval '1 hour',now()),
    (v_above_capture,v_above_owner,'ANALYZED',jsonb_build_object('residentUserId',v_above_owner,'analysisId',v_above_analysis,'imageSha256',v_hash,'valuationStatus','approved','identification',jsonb_build_object('objectName','Above fixture')),now()+interval '1 hour',now()),
    (v_unvalued_capture,v_above_owner,'ANALYZED',jsonb_build_object('residentUserId',v_above_owner,'analysisId',v_unvalued_analysis,'imageSha256',repeat('9',64),'valuationStatus','unavailable','identification',jsonb_build_object('objectName','Unvalued fixture')),now()+interval '1 hour',now()),
    (v_pickup_capture,v_pickup_owner,'ANALYZED',jsonb_build_object('residentUserId',v_pickup_owner,'analysisId',v_pickup_analysis,'imageSha256',v_hash,'valuationStatus','approved','identification',jsonb_build_object('objectName','Pickup fixture')),now()+interval '1 hour',now());

  insert into public.resident_capture_valuation_inputs(
    id,capture_id,collection_id,resident_user_id,image_sha256,approved_by,buyer_rate,measurement,recovery_costs,approved_at,expires_at)
  values
    (v_below_approval,v_below_capture,v_below_collection,v_owner,v_hash,v_operator,jsonb_build_object('sourceType','confirmed_buyer_quote','verified',true,'active',true),jsonb_build_object('weightBasis','verified_scale','weightLb',1),jsonb_build_object('evidenceReference','Below fixture'),now(),now()+interval '1 hour'),
    (v_exact_approval,v_exact_capture,v_exact_collection,v_other,v_hash,v_operator,jsonb_build_object('sourceType','confirmed_buyer_quote','verified',true,'active',true),jsonb_build_object('weightBasis','verified_scale','weightLb',1),jsonb_build_object('evidenceReference','Exact fixture'),now(),now()+interval '1 hour'),
    (v_above_approval,v_above_capture,v_above_collection,v_above_owner,v_hash,v_operator,jsonb_build_object('sourceType','confirmed_buyer_quote','verified',true,'active',true),jsonb_build_object('weightBasis','verified_scale','weightLb',1),jsonb_build_object('evidenceReference','Above fixture'),now(),now()+interval '1 hour'),
    (v_expired_approval,v_pickup_capture,v_pickup_collection,v_pickup_owner,v_hash,v_operator,jsonb_build_object('sourceType','confirmed_buyer_quote','verified',true,'active',true),jsonb_build_object('weightBasis','verified_scale','weightLb',1),jsonb_build_object('evidenceReference','Expired fixture'),now()-interval '2 hours',now()-interval '1 hour');

  update public.scan_capture_analyses a set analysis=a.analysis||jsonb_build_object('approvedAcquisition',jsonb_build_object('approvalId',
    case a.capture_id
      when v_below_capture then v_below_approval
      when v_exact_capture then v_exact_approval
      when v_above_capture then v_above_approval
      else v_expired_approval
    end))
  where a.capture_id in (v_below_capture,v_exact_capture,v_above_capture,v_pickup_capture);

  perform set_config('request.jwt.claims','{"role":"service_role"}',true);

  if round(public.resident_collection_release_gross(v_below_collection)*0.30,2) is distinct from 39.99
    or public.resident_asset_lifecycle_status(v_below_collection,v_below_item)<>'VALUED' then
    raise exception 'Below-threshold approved inventory did not derive VALUED.';
  end if;
  begin
    perform public.resident_staging_verification_context(v_owner,v_below_collection,1,gen_random_uuid());
    raise exception 'The $39.99 fixture entered verified staging.';
  exception when invalid_parameter_value then
    if sqlerrm is distinct from 'Your confirmed offer must reach $40.' then raise; end if;
  end;
  if public.resident_asset_lifecycle_status(v_exact_collection,v_exact_item)<>'STAGING_ELIGIBLE' then
    raise exception 'Exact-$40 approved collection did not derive STAGING_ELIGIBLE.';
  end if;
  if public.resident_asset_lifecycle_status(v_above_collection,v_above_item)<>'VALUED' then
    raise exception 'A mixed collection was marked staging-eligible while an asset lacked approval.';
  end if;
  if public.resident_asset_lifecycle_status(v_above_collection,v_unvalued_item)<>'SCANNED' then
    raise exception 'Unvalued inventory was promoted by another approved asset.';
  end if;
  update public.scan_collection_items set status='removed',removed_at=now() where id=v_unvalued_item;
  update public.scan_collections set item_count=1 where id=v_above_collection;
  if public.resident_asset_lifecycle_status(v_above_collection,v_above_item)<>'STAGING_ELIGIBLE' then
    raise exception 'Above-threshold fully valued collection did not derive STAGING_ELIGIBLE.';
  end if;
  if public.resident_asset_lifecycle_status(v_pickup_collection,v_pickup_item)<>'SCANNED' then
    raise exception 'Expired approval did not leave asset SCANNED.';
  end if;

  update public.scan_collection_items set status='accepted',removed_at=null,review_state='rejected'
  where id=v_above_item;
  if public.resident_asset_lifecycle_status(v_above_collection,v_above_item)<>'SCANNED' then
    raise exception 'Rejected inventory lifecycle is not SCANNED.';
  end if;
  update public.scan_collection_items set review_state='verified' where id=v_above_item;
  update public.resident_capture_valuation_inputs set revoked_at=now() where id=v_above_approval;
  if public.resident_asset_lifecycle_status(v_above_collection,v_above_item)<>'SCANNED' then
    raise exception 'Revoked approval still appears valued.';
  end if;

  update public.scan_capture_analyses
  set resident_user_id=v_other
  where capture_id=v_below_capture;
  if public.resident_asset_lifecycle_status(v_below_collection,v_below_item)<>'SCANNED' then
    raise exception 'Cross-owner analysis changed lifecycle.';
  end if;
  update public.scan_capture_analyses set resident_user_id=v_owner where capture_id=v_below_capture;
  update public.scan_collection_items set status='removed',removed_at=now() where id=v_below_item;
  if public.resident_asset_lifecycle_status(v_below_collection,v_below_item)<>'SCANNED' then
    raise exception 'Removed inventory lifecycle is not SCANNED.';
  end if;

  update public.resident_capture_valuation_inputs set revoked_at=now() where id=v_expired_approval;
  insert into public.resident_capture_valuation_inputs(
    id,capture_id,collection_id,resident_user_id,image_sha256,approved_by,buyer_rate,measurement,recovery_costs,expires_at)
  values(v_pickup_approval,v_pickup_capture,v_pickup_collection,v_pickup_owner,v_hash,v_operator,
    '{"sourceType":"confirmed_buyer_quote"}','{"weightBasis":"verified_scale"}','{}',now()+interval '1 hour');
  update public.scan_capture_analyses set analysis=analysis||jsonb_build_object('approvedAcquisition',
    jsonb_build_object('approvalId',v_pickup_approval)) where capture_id=v_pickup_capture;
  insert into storage.objects(bucket_id,name) values ('collection-evidence',
    format('%s/%s/staging/%s.jpg',v_pickup_owner,v_pickup_collection,v_staging_capture));
  perform public.resident_record_staging_verification(v_pickup_owner,v_pickup_collection,1,v_attempt,
    jsonb_build_array(jsonb_build_object('id',v_staging_capture,'hash',repeat('8',64))),
    jsonb_build_object('phase','staging','visuallyMatched',true,'findings','[]'::jsonb,'items',
      jsonb_build_array(jsonb_build_object('assetId',v_pickup_item,'outcome','matched',
        'checkpointPhotoIds',jsonb_build_array(v_staging_capture)))));
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',v_pickup_owner)::text,true);
  v_projection := public.resident_lock_verified_staging(v_pickup_collection,1,v_attempt,v_staging_capture);
  v_scan := (v_projection->>'scanId')::uuid;
  if v_scan is null or v_projection->>'status' is distinct from 'STAGED_LOCKED'
    or (v_projection->>'version')::bigint is distinct from 2
    or v_projection->>'estimatedResidentDollars' is distinct from '40.00'
    or v_projection->>'fundingReady' is distinct from 'false' then
    raise exception 'Verified staging did not produce a private $40 lock: %',v_projection;
  end if;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);

  begin
    update public.scans set bounty_status='open' where id=v_scan;
    raise exception 'Pilot publication succeeded before authorization.';
  exception when object_not_in_prerequisite_state then
    if sqlerrm is distinct from 'Verified funding is required before bounty publication.' then raise; end if;
  end;
  insert into public.pilot_authorizations(
    authorization_id,collection_id,scan_id,authorized_operator_user_id,designated_driver_user_id,
    resident_user_id,payment_mode,status,staging_verification_reference,audit_reason,expires_at)
  values(v_authorization,v_pickup_collection,v_scan,v_operator,v_driver,v_pickup_owner,'nonpayable','active',
    v_attempt,'Isolated lifecycle fixture',now()+interval '1 hour');
  -- An Operator-prepared fixture crosses the existing guarded transition. The
  -- Resident lock above remains private and does not perform this update.
  update public.scans set bounty_status='open',bounty_created=true,
    pickup_photo_url=format('%s/%s/staging/%s.jpg',v_pickup_owner,v_pickup_collection,v_staging_capture),
    pickup_photo_at=now(),pickup_lat=29.18,pickup_lng=-82.14,location_accuracy_m=5
  where id=v_scan;
  select id into strict v_job from public.jobs where scan_id=v_scan and status='PENDING';

  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',v_other)::text,true);
  set local role authenticated;
  if exists(select 1 from public.scans where id=v_scan) then
    raise exception 'Pilot bounty is visible to a non-designated Driver.';
  end if;
  begin
    perform public.claim_job(v_job);
    raise exception 'A non-designated Driver claimed the pilot job.';
  exception when insufficient_privilege then
    if sqlerrm is distinct from 'Valid designated pilot driver authorization required.' then raise; end if;
  end;
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',v_driver)::text,true);
  if not exists(select 1 from public.scans where id=v_scan) then
    raise exception 'Pilot bounty is hidden from the designated Driver.';
  end if;
  perform public.claim_job(v_job);
  perform public.job_mark_en_route(v_job);
  perform public.job_mark_arrived(v_job);
  reset role;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);

  insert into storage.objects(bucket_id,name) values
    ('driver-pickup-evidence',v_driver||'/'||v_job||'/'||v_wide||'/image.jpg'),
    ('driver-pickup-evidence',v_driver||'/'||v_job||'/'||v_detail||'/image.jpg');
  v_captures := jsonb_build_array(
    jsonb_build_object('capture_id',v_wide,'object_path',v_driver||'/'||v_job||'/'||v_wide||'/image.jpg','sha256_hex',v_valid_wide_hash,'capture_angle','wide','latitude',29.18,'longitude',-82.14,'gps_accuracy_m',5,'captured_at',now()),
    jsonb_build_object('capture_id',v_detail,'object_path',v_driver||'/'||v_job||'/'||v_detail||'/image.jpg','sha256_hex',v_valid_detail_hash,'capture_angle','detail','latitude',29.18,'longitude',-82.14,'gps_accuracy_m',5,'captured_at',now()));
  v_verified := jsonb_build_object(
    'verified',true,'visually_distinct',true,'collectionId',v_pickup_collection,
    'report',jsonb_build_object(
      'phase','pickup','visuallyMatched',true,'findings','[]'::jsonb,
      'items',jsonb_build_array(jsonb_build_object(
        'assetId',v_pickup_item,'outcome','matched',
        'checkpointPhotoIds',jsonb_build_array(v_wide,v_detail)
      ))
    )
  );
  v_bad_pickup_report := jsonb_set(v_verified,'{report,items,0,assetId}',to_jsonb(v_other::text));

  begin
    update public.pilot_authorizations set status='revoked',revoked_at=now() where authorization_id=v_authorization;
    perform public.job_verify_pickup_multi(v_job,v_driver,v_captures,v_verified);
    raise exception 'Pickup succeeded after pilot authorization was revoked.';
  exception when insufficient_privilege then
    if sqlerrm is distinct from 'Active pilot authorization required' then raise; end if;
  end;

  begin
    perform public.job_verify_pickup_multi(v_job,v_driver,jsonb_set(v_captures,'{1,sha256_hex}',to_jsonb(repeat('b',63))),v_verified);
    raise exception 'Malformed evidence was accepted.';
  exception when others then
    if sqlerrm is distinct from 'Invalid hash or angle' then
      raise;
    end if;
  end;
  begin
    perform public.job_verify_pickup_multi(v_job,v_driver,jsonb_set(v_captures,'{1,capture_angle}','"wide"'),v_verified);
    raise exception 'Repeated pickup angle was accepted.';
  exception when invalid_parameter_value then
    if sqlerrm is distinct from 'Duplicate capture, hash or angle' then raise; end if;
  end;
  if exists(select 1 from public.job_pickup_evidence where job_id=v_job) then
    raise exception 'A failed pickup batch retained partial evidence.';
  end if;
  begin
    perform public.job_verify_pickup_multi(v_job,v_driver,v_captures,v_bad_pickup_report);
    raise exception 'Pickup evidence for another material created an Active Load.';
  exception when object_not_in_prerequisite_state then
    if sqlerrm not like 'Pickup comparison must match every staged material%' then raise; end if;
  end;
  if exists(select 1 from public.job_pickup_evidence where job_id=v_job)
    or exists(select 1 from public.driver_active_loads where job_id=v_job) then
    raise exception 'Rejected comparison retained pickup evidence or custody.';
  end if;
  begin
    perform public.receive_driver_active_load(gen_random_uuid(),v_operator,100,10,
      'Ocala receiving bay','pilot-ticket-001',v_transfer_key);
    raise exception 'Intake received a load that was never verified.';
  exception when object_not_in_prerequisite_state then null;
  end;

  begin
    perform public.job_verify_pickup_multi(v_job,v_other,jsonb_build_array(
      jsonb_build_object('capture_id',v_wide,'object_path',v_other||'/'||v_job||'/'||v_wide||'/image.jpg','sha256_hex',v_valid_wide_hash,'capture_angle','wide','latitude',29.18,'longitude',-82.14,'gps_accuracy_m',5,'captured_at',now()),
      jsonb_build_object('capture_id',v_detail,'object_path',v_other||'/'||v_job||'/'||v_detail||'/image.jpg','sha256_hex',v_valid_detail_hash,'capture_angle','detail','latitude',29.18,'longitude',-82.14,'gps_accuracy_m',5,'captured_at',now())),
      jsonb_build_object('verified',true,'visually_distinct',true));
    raise exception 'Cross-owner pickup evidence was accepted.';
  exception when others then
    if sqlerrm is distinct from 'Assigned ARRIVED job required' then
      raise;
    end if;
  end;

  perform set_config('request.jwt.claims','{"role":"anon"}',true);
  begin
    perform public.job_verify_pickup_multi(v_job,v_driver,'[]'::jsonb,jsonb_build_object('verified',true,'visually_distinct',true));
    raise exception 'Unauthorized pickup function execution was accepted.';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);

  perform public.job_verify_pickup_multi(v_job,v_driver,v_captures,v_verified);

  if not exists(select 1 from public.jobs where id=v_job and status='PICKUP_VERIFIED'
      and pickup_verified_at is not null and intake_id is null and passport_id is null)
    or exists(select 1 from public.pilot_nonpayable_settlements where job_id=v_job)
    or (select array_agg(capture_angle order by capture_angle) from public.job_pickup_evidence
      where job_id=v_job and verification_status='VERIFIED') is distinct from array['detail','wide'] then
    raise exception 'Pickup did not stop at verified Active Load with exactly two angles.';
  end if;

  if public.resident_asset_lifecycle_status(v_pickup_collection,v_pickup_item)<>'PICKUP_VERIFIED' then
    raise exception 'Verified multi-angle pickup did not derive PICKUP_VERIFIED.';
  end if;
  select id into strict v_active_load from public.driver_active_loads
    where job_id=v_job and scan_id=v_scan and collection_id=v_pickup_collection
      and driver_user_id=v_driver and status='ACTIVE';
  if (select count(*) from public.driver_active_load_items
      where active_load_id=v_active_load and collection_item_id=v_pickup_item)<>1
    or (select count(*) from public.driver_active_load_item_evidence e
      join public.driver_active_load_items i on i.id=e.active_load_item_id
      where i.active_load_id=v_active_load and e.pickup_evidence_id in (v_wide,v_detail))<>2
    or (select count(*) from public.active_load_events
      where active_load_id=v_active_load and event_type='DRIVER_CUSTODY_CONFIRMED')<>1
    or exists(select 1 from public.pilot_nonpayable_settlements where job_id=v_job) then
    raise exception 'Verified pickup did not atomically create exactly one material-bound Driver Active Load.';
  end if;
  if has_table_privilege('service_role','public.job_pickup_evidence','UPDATE')
    or has_table_privilege('service_role','public.job_pickup_evidence','DELETE') then
    raise exception 'Service role can mutate immutable Driver pickup evidence directly.';
  end if;
  set local role service_role;
  begin
    update public.job_pickup_evidence set verification_status='REJECTED' where id=v_wide;
    raise exception 'Service role directly mutated verified pickup evidence.';
  exception when insufficient_privilege then null;
  end;
  reset role;

  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',v_driver)::text,true);
  set local role authenticated;
  if (select count(*) from public.driver_active_loads where id=v_active_load)<>1
    or (select count(*) from public.driver_active_load_items where active_load_id=v_active_load)<>1 then
    raise exception 'The assigned Driver cannot read their Active Load and material membership.';
  end if;
  begin
    update public.driver_active_loads set status='INTAKE_RECEIVED' where id=v_active_load;
    raise exception 'A Driver directly modified Active Load custody.';
  exception when insufficient_privilege then null;
  end;
  reset role;
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',v_other)::text,true);
  set local role authenticated;
  if exists(select 1 from public.driver_active_loads where id=v_active_load)
    or exists(select 1 from public.driver_active_load_items where active_load_id=v_active_load) then
    raise exception 'An unauthorized Driver read another Driver Active Load.';
  end if;
  reset role;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);

  begin
    perform public.job_verify_pickup_multi(v_job,v_driver,v_captures,v_verified);
    raise exception 'Duplicate pickup verification created a second Active Load.';
  exception when object_not_in_prerequisite_state then
    if sqlerrm not like 'Assigned ARRIVED job required%' then raise; end if;
  end;
  if (select count(*) from public.driver_active_loads where job_id=v_job)<>1 then
    raise exception 'Duplicate pickup verification duplicated custody.';
  end if;

  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',v_pickup_owner)::text,true);
  v_projection := public.resident_collection_release_projection(v_pickup_collection);
  if v_projection#>>'{items,0,lifecycleStatus}' is distinct from 'PICKUP_VERIFIED' then
    raise exception 'The owner projection did not retain verified pickup.';
  end if;
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',v_other)::text,true);
  begin
    perform public.resident_collection_release_projection(v_pickup_collection);
    raise exception 'The non-owner could read a verified collection.';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);

  begin
    perform public.receive_driver_active_load(v_active_load,v_other,100,10,
      'Ocala receiving bay','unauthorized-ticket',gen_random_uuid());
    raise exception 'An unauthorized operator transferred Driver custody.';
  exception when insufficient_privilege then
    if sqlerrm is distinct from 'Active designated nonpayable pilot authorization required.' then raise; end if;
  end;

  v_transfer := public.receive_driver_active_load(v_active_load,v_operator,100,10,
    'Ocala receiving bay','pilot-ticket-001',v_transfer_key);
  if v_transfer->>'status' is distinct from 'INTAKE_RECEIVED'
    or v_transfer->>'active_load_id' is distinct from v_active_load::text
    or not exists(select 1 from public.driver_active_loads where id=v_active_load
      and status='INTAKE_RECEIVED' and driver_user_id=v_driver and intake_id=(v_transfer->>'intake_id')::uuid
      and received_by=v_operator and destination='Ocala receiving bay'
      and receipt_reference='pilot-ticket-001' and gross_lb=100 and tare_lb=10 and net_lb=90)
    or not exists(select 1 from public.intake_materials where intake_id=(v_transfer->>'intake_id')::uuid
      and passport_id=(v_transfer->>'passport_id')::bigint and active_load_id=v_active_load
      and collection_item_id=v_pickup_item and material_snapshot->'materials'='["copper"]'::jsonb)
    or (select count(*) from public.passports where id=(v_transfer->>'passport_id')::bigint
      and intake_id=(v_transfer->>'intake_id')::uuid)<>1
    or not exists(select 1 from public.intakes where id=(v_transfer->>'intake_id')::uuid
      and weight_lb=90 and operator=v_operator::text)
    or not exists(select 1 from public.jobs where id=v_job and status='COMPLETED'
      and intake_id=(v_transfer->>'intake_id')::uuid and passport_id=(v_transfer->>'passport_id')::bigint)
    or (select count(*) from public.active_load_events where active_load_id=v_active_load)<>2
    or not exists(select 1 from public.active_load_events where active_load_id=v_active_load
      and event_type='CUSTODY_TRANSFERRED_TO_INTAKE' and actor_user_id=v_operator
      and metadata->>'receiptReference'='pilot-ticket-001'
      and metadata->>'intakeId'=v_transfer->>'intake_id'
      and metadata->>'passportId'=v_transfer->>'passport_id'
      and metadata->>'materialCount'='1')
    or not exists(select 1 from public.pilot_nonpayable_settlements where job_id=v_job
      and payment_mode='nonpayable' and payable=false and actual_funds_transferred_usd=0
      and estimated_gross_usd=0 and resident_allocation_usd=0
      and driver_allocation_usd=0 and watchtower_allocation_usd=0) then
    raise exception 'Intake did not receive the exact verified load with auditable, nonpayable custody transfer.';
  end if;
  if public.resident_asset_lifecycle_status(v_pickup_collection,v_pickup_item)<>'PICKUP_VERIFIED'
    or not exists(select 1 from public.scan_collection_items where id=v_pickup_item
      and collection_id=v_pickup_collection and status='accepted'
      and normalized_materials='["copper"]'::jsonb) then
    raise exception 'Intake transfer did not preserve original material history.';
  end if;
  begin
    update public.driver_active_load_items set verification_report='{}'::jsonb
    where active_load_id=v_active_load;
    raise exception 'Active Load material membership was mutable.';
  exception when object_not_in_prerequisite_state then
    if sqlerrm is distinct from 'Custody history is append-only.' then raise; end if;
  end;
  begin
    delete from public.driver_active_load_item_evidence where active_load_id=v_active_load;
    raise exception 'Pickup evidence links were mutable.';
  exception when object_not_in_prerequisite_state then
    if sqlerrm is distinct from 'Custody history is append-only.' then raise; end if;
  end;
  begin
    update public.active_load_events set metadata='{}'::jsonb where active_load_id=v_active_load;
    raise exception 'Custody events were mutable.';
  exception when object_not_in_prerequisite_state then
    if sqlerrm is distinct from 'Custody history is append-only.' then raise; end if;
  end;
  begin
    delete from public.intake_materials where active_load_id=v_active_load;
    raise exception 'Intake material transfer history was mutable.';
  exception when object_not_in_prerequisite_state then
    if sqlerrm is distinct from 'Custody history is append-only.' then raise; end if;
  end;
  v_projection := public.receive_driver_active_load(v_active_load,v_operator,100,10,
    'Ocala receiving bay','pilot-ticket-001',v_transfer_key);
  if v_projection->>'idempotent_replay' is distinct from 'true'
    or v_projection->>'intake_id' is distinct from v_transfer->>'intake_id'
    or (select count(*) from public.intake_materials where active_load_id=v_active_load)<>1
    or (select count(*) from public.active_load_events where active_load_id=v_active_load)<>2 then
    raise exception 'Idempotent Intake replay duplicated custody, material, or audit records.';
  end if;
  begin
    perform public.receive_driver_active_load(v_active_load,v_operator,100,10,
      'Ocala receiving bay','different-ticket',gen_random_uuid());
    raise exception 'A second idempotency key duplicated Intake custody.';
  exception when unique_violation then null;
  end;
  begin
    update public.pilot_nonpayable_settlements set payable=true where job_id=v_job;
    raise exception 'Pilot settlement could become payable.';
  exception when check_violation then null;
  end;
  begin
    update public.pilot_nonpayable_settlements set actual_funds_transferred_usd=1 where job_id=v_job;
    raise exception 'Pilot settlement could record funds transferred.';
  exception when check_violation then null;
  end;

  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  v_projection := public.resident_public_collection_view(jsonb_build_object(
    'collectionId',v_above_collection,'routing',jsonb_build_object('status','private','action','REQUEST_PICKUP','policy','secret'),
    'estimatedHighRecoverableUsd',200,'stagedSnapshot',jsonb_build_object('secret',true),
    'items',jsonb_build_array(jsonb_build_object(
      'id',v_above_item,'summary','Buyer trade grade gross margin',
      'materials',jsonb_build_array('Copper','https://buyer.invalid'),
      'identification',jsonb_build_object('objectName','Copper fixture','approvedAcquisition',jsonb_build_object('approvalId','secret'),
        'indicativeValuation',jsonb_build_object('kind','indicative_market','residentLowUsd',60,'residentHighUsd',80,'expiresAt',now()+interval '1 hour')),
      'estimatedValueHigh',200))));

  if v_projection ? 'estimatedHighRecoverableUsd' or v_projection ? 'stagedSnapshot'
    or v_projection->'routing' ? 'policy'
    or v_projection->'items'->0->'identification' ? 'approvedAcquisition'
    or v_projection->'items'->0->>'summary' is distinct from 'Recorded material'
    or v_projection->'items'->0->'materials' ? 'https://buyer.invalid'
  then
    raise exception 'Resident projection privacy or strict label sanitization failed.';
  end if;
  if has_function_privilege('authenticated','public.resident_asset_lifecycle_status(uuid,uuid)','execute')
    or has_function_privilege('anon','public.resident_asset_lifecycle_status(uuid,uuid)','execute')
    or has_function_privilege('service_role','public.resident_asset_lifecycle_status(uuid,uuid)','execute')
  then
    raise exception 'Derived lifecycle function privilege is too broad.';
  end if;
  if has_function_privilege('service_role','public.job_verify_pickup(uuid,bigint,uuid,text,timestamptz,numeric,numeric,numeric,jsonb)','execute')
    or has_function_privilege('authenticated','public.job_verify_pickup_multi(bigint,uuid,jsonb,jsonb)','execute')
    or has_function_privilege('authenticated','public.complete_pilot_job_custody(bigint,uuid,numeric,numeric,numeric,bigint)','execute')
    or has_function_privilege('service_role','public.complete_pilot_job_custody(bigint,uuid,numeric,numeric,numeric,bigint)','execute')
    or has_function_privilege('authenticated','public.receive_driver_active_load(uuid,uuid,numeric,numeric,text,text,uuid)','execute')
    or has_table_privilege('authenticated','public.driver_active_loads','UPDATE')
    or has_table_privilege('authenticated','public.driver_active_load_items','UPDATE')
    or has_table_privilege('authenticated','public.active_load_events','DELETE')
    or has_table_privilege('service_role','public.job_pickup_evidence','UPDATE')
    or has_table_privilege('service_role','public.job_pickup_evidence','DELETE')
    or has_table_privilege('service_role','public.pilot_nonpayable_settlements','UPDATE') then
    raise exception 'Pilot pickup, Active Load, or settlement grants widened.';
  end if;
  if exists(select 1 from pg_attribute a join pg_class c on c.oid=a.attrelid
    where c.relname='scan_collection_items' and a.attname like 'lifecycle_%')
  then
    raise exception 'Persisted lifecycle column exists.';
  end if;
end $$;

select 'resident asset lifecycle isolated acceptance checks passed' as result;
rollback;
