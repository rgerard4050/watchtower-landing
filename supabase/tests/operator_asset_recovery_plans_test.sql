-- Run only against a disposable local PostgreSQL fixture.
begin;
do $$
declare op uuid:=gen_random_uuid(); resident uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid();
 item uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); analysis uuid:=gen_random_uuid();
 receipt jsonb; before_c jsonb; before_i jsonb;
begin
 insert into public.operators values(op);
 insert into public.scan_collections values(cid,'DRAFT',3,null);
 insert into public.scan_collection_items values(item,cid,'accepted','attached',analysis,null);
 select to_jsonb(c) into before_c from public.scan_collections c where id=cid;
 select to_jsonb(i) into before_i from public.scan_collection_items i where id=item;
 if has_table_privilege('authenticated','public.operator_asset_recovery_plans','select')
 or has_table_privilege('service_role','public.operator_asset_recovery_plans','insert,update,delete')
 or has_function_privilege('anon','public.operator_read_asset_recovery_plans(uuid,uuid)','execute')
 or has_function_privilege('authenticated','public.operator_record_asset_recovery_plan(uuid,uuid,uuid,bigint,text,text,text,text,text)','execute')
 or not has_function_privilege('service_role','public.operator_read_asset_recovery_plans(uuid,uuid)','execute') then
 raise exception 'Unexpected privilege'; end if;
 perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
 begin
 perform public.operator_read_asset_recovery_plans(op,item);
 raise exception 'Browser read accepted';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 begin
 perform public.operator_record_asset_recovery_plan(resident,item,rid,3,'hold','','','','Get quote');
 raise exception 'Nonoperator accepted';
 exception when insufficient_privilege then null; end;
 begin
 perform public.operator_record_asset_recovery_plan(op,item,rid,2,'hold','','','','Get quote');
 raise exception 'Stale version accepted';
 exception when serialization_failure then null; end;
 begin
 perform public.operator_record_asset_recovery_plan(op,item,rid,3,'publish','','','','Get quote');
 raise exception 'Invalid pathway accepted';
 exception when invalid_parameter_value then null; end;
 receipt:=public.operator_record_asset_recovery_plan(op,item,rid,3,'parts_recovery','Fixture buyer','Label','Unverified','Get quote');
 if receipt->>'collection_id'<>cid::text or receipt->>'analysis_id'<>analysis::text or
 receipt is distinct from public.operator_record_asset_recovery_plan(op,item,rid,3,'parts_recovery','Fixture buyer','Label','Unverified','Get quote')
 or public.operator_read_asset_recovery_plans(op,item) is distinct from jsonb_build_array(receipt)
 or (select to_jsonb(c) from public.scan_collections c where id=cid) is distinct from before_c
 or (select to_jsonb(i) from public.scan_collection_items i where id=item) is distinct from before_i then
 raise exception 'Lineage, reload, replay or canonical state changed'; end if;
 begin
 perform public.operator_record_asset_recovery_plan(op,item,rid,3,'hold','','','','Different');
 raise exception 'Conflicting replay accepted';
 exception when unique_violation then null; end;
 update public.scan_collections set version=4,status='ABANDONED' where id=cid;
 if receipt is distinct from public.operator_record_asset_recovery_plan(op,item,rid,3,'parts_recovery','Fixture buyer','Label','Unverified','Get quote') then
 raise exception 'Original retry did not survive collection change'; end if;
 begin
 perform public.operator_record_asset_recovery_plan(op,item,gen_random_uuid(),4,'hold','','','','New action');
 raise exception 'Abandoned collection accepted';
 exception when object_not_in_prerequisite_state then null; end;
 if (select count(*) from public.operator_asset_recovery_plans)<>1 then raise exception 'Unexpected extra plan';end if;
end $$;
rollback;
