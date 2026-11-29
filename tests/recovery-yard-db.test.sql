begin;
do $$
declare op uuid:=gen_random_uuid(); driver uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); eid uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); photo text; pickup text; receipt jsonb; t timestamptz:=now();
begin
photo:=op::text||'/1/'||rid::text||'.jpg';pickup:=driver::text||'/1/'||eid::text||'.jpg';
insert into public.operators values(op);
insert into public.scans values(sid,'claimed');
insert into public.scan_collections values(cid,sid,'STAGED_LOCKED');
insert into public.jobs values(1,sid,driver,'ARRIVED',null,null,null);
perform set_config('request.jwt.claims','{"role":"service_role"}',true);
if has_function_privilege('service_role','public.operator_receive_recovery_load(uuid,bigint,uuid,text,text,text,numeric,numeric,text,text,text)','execute') or has_table_privilege('authenticated','public.recovery_yard_receipts','select,insert,update,delete') then raise exception 'Candidate exposed';end if;
begin perform public.operator_receive_recovery_load(op,1,rid,'yard','ticket',photo,120,20,'Copper','fixture','quote');raise exception 'Unverified load accepted';exception when object_not_in_prerequisite_state then null;end;
update public.jobs set status='PICKUP_VERIFIED',pickup_verified_at=t where id=1;
insert into public.job_pickup_evidence values(eid,1,sid,driver,'VERIFIED',t,pickup);
begin perform public.operator_receive_recovery_load(op,1,rid,'yard','ticket',photo,120,20,'Copper','fixture','quote');raise exception 'Missing pickup object accepted';exception when object_not_in_prerequisite_state then null;end;
insert into storage.objects values('driver-pickup-evidence',pickup);
begin perform public.operator_receive_recovery_load(op,1,rid,'yard','ticket',photo,120,20,'Copper','fixture','quote');raise exception 'Missing yard object accepted';exception when object_not_in_prerequisite_state then null;end;
insert into storage.objects values('intake-evidence',photo);
begin perform public.operator_receive_recovery_load(driver,1,rid,'yard','ticket',photo,120,20,'Copper','fixture','quote');raise exception 'Unauthorized actor accepted';exception when insufficient_privilege then null;end;
begin perform public.operator_receive_recovery_load(op,1,rid,'yard','ticket',photo,20,120,'Copper','fixture','quote');raise exception 'Invalid weight accepted';exception when invalid_parameter_value then null;end;
receipt:=public.operator_receive_recovery_load(op,1,rid,'yard','ticket',photo,120,20,'Copper','fixture','quote');
if (receipt->>'net_lb')::numeric<>100 or receipt->>'collection_id'<>cid::text or receipt->>'pickup_evidence_id'<>eid::text or receipt is distinct from public.operator_receive_recovery_load(op,1,rid,'yard','ticket',photo,120,20,'Copper','fixture','quote') then raise exception 'Receipt lineage or retry failed';end if;
begin perform public.operator_receive_recovery_load(op,1,rid,'yard','ticket',photo,121,20,'Copper','fixture','quote');raise exception 'Conflicting replay accepted';exception when unique_violation then null;end;
if (select count(*) from public.recovery_yard_receipts)<>1 or (select status from public.jobs where id=1)<>'PICKUP_VERIFIED' or (select bounty_status from public.scans where id=sid)<>'claimed' or exists(select 1 from public.intakes) or exists(select 1 from public.passports) then raise exception 'Unexpected state or financial transition';end if;
end$$;
rollback;
