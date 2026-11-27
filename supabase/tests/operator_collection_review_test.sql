-- Isolated database only. The transaction leaves no fixture data.
begin;
do $$
declare
  resident_id uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  operator_id uuid := gen_random_uuid();
  collection_id uuid := gen_random_uuid();
  request_id uuid := gen_random_uuid();
  final_path text := owner_id || '/' || collection_id || '/staging/final.jpg';
  before_review jsonb;
  approved jsonb;
begin
  insert into auth.users(id) values (owner_id), (operator_id);
  insert into public.operators(id) values (operator_id);
  insert into public.residents(id, user_id, wallet_id) values (resident_id, owner_id, owner_id::text);
  insert into public.scan_collections(id, resident_id, resident_user_id, status, final_staging_photo_path)
    values (collection_id, resident_id, owner_id, 'STAGED_LOCKED', final_path)
    returning to_jsonb(scan_collections) into before_review;
  if has_table_privilege('authenticated','public.operator_collection_reviews','select,insert,update,delete')
    or has_table_privilege('service_role','public.operator_collection_reviews','insert,update,delete')
    or has_function_privilege('authenticated','public.operator_record_collection_review(uuid,uuid,uuid,text,text,boolean)','execute') then
    raise exception 'Review history is mutable outside the audited command.';
  end if;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  begin
    perform public.operator_record_collection_review(owner_id, collection_id, request_id, 'hold', 'Check label.', false);
    raise exception 'Non-Operator was allowed to record a review.';
  exception when insufficient_privilege then null; end;
  begin
    perform public.operator_record_collection_review(operator_id, collection_id, request_id, 'approve', 'Checked.', true);
    raise exception 'A collection without a final photo was approved.';
  exception when object_not_in_prerequisite_state then null; end;
  insert into storage.objects(bucket_id, name) values ('collection-evidence', final_path);
  approved := public.operator_record_collection_review(operator_id, collection_id, request_id, 'approve', 'Checked.', true);
  if approved->>'decision' is distinct from 'approve'
    or approved is distinct from public.operator_record_collection_review(operator_id, collection_id, request_id, 'approve', 'Checked.', true)
    or (select to_jsonb(c) from public.scan_collections c where c.id = collection_id) is distinct from before_review then
    raise exception 'Review replay changed the original review or collection.';
  end if;
  begin
    perform public.operator_record_collection_review(operator_id, collection_id, request_id, 'reject', 'Changed.', true);
    raise exception 'Review request ID accepted conflicting decisions.';
  exception when unique_violation then null; end;
end $$;
select 'operator membership, final photo, append-only audit and idempotency passed' as result;
rollback;
