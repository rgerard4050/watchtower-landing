begin;
do $$
declare op uuid:=gen_random_uuid(); c1 uuid:=gen_random_uuid();c2 uuid:=gen_random_uuid();s1 uuid:=gen_random_uuid();s2 uuid:=gen_random_uuid();rid uuid:=gen_random_uuid();receipt jsonb;
begin
insert into public.operators values(op);
insert into public.scans values(s1,null),(s2,null);
insert into public.scan_collections values(c1,'STAGED_LOCKED',s1),(c2,'STAGED_LOCKED',s2);
insert into public.material_events values(c1,'ROUTED','OPERATOR_REVIEW'),(c2,'ROUTED','OPERATOR_REVIEW');
insert into public.operator_collection_reviews(id,collection_id,decision,final_photo_reviewed) values(gen_random_uuid(),c1,'approve',true),(gen_random_uuid(),c2,'approve',true);
insert into public.scan_offer_estimates_private(scan_id,estimated_total_high_usd) values(s1,150),(s2,150);
if has_function_privilege('service_role','public.operator_reserve_recovery_funding(uuid,uuid,uuid,bigint,text)','execute') or has_table_privilege('service_role','public.recovery_funding_budget','insert,update,delete') then raise exception 'Candidate exposed';end if;
perform set_config('request.jwt.claims','{"role":"service_role"}',true);
begin perform public.operator_reserve_recovery_funding(op,c1,rid,1000,'fixture cost');raise exception 'No budget accepted';exception when object_not_in_prerequisite_state then null;end;
insert into public.recovery_funding_budget values(true,10000,2000,'synthetic reconciliation',now(),now()+interval '5 minutes',op);
begin perform public.operator_reserve_recovery_funding(gen_random_uuid(),c1,rid,1000,'fixture cost');raise exception 'Nonoperator accepted';exception when insufficient_privilege then null;end;
receipt:=public.operator_reserve_recovery_funding(op,c1,rid,1000,'fixture cost');
if receipt->>'resident_cents'<>'4500' or receipt->>'driver_cents'<>'1500' or receipt is distinct from public.operator_reserve_recovery_funding(op,c1,rid,1000,'fixture cost') then raise exception 'Incorrect allocation or replay';end if;
begin perform public.operator_reserve_recovery_funding(op,c1,rid,1001,'fixture cost');raise exception 'Conflicting replay accepted';exception when unique_violation then null;end;
begin perform public.operator_reserve_recovery_funding(op,c2,gen_random_uuid(),1000,'fixture cost');raise exception 'Overspend accepted';exception when object_not_in_prerequisite_state then null;end;
update public.recovery_funding_budget set expires_at=now()-interval '1 second',observed_at=now()-interval '1 minute';
begin perform public.operator_reserve_recovery_funding(op,c2,gen_random_uuid(),0,'fixture cost');raise exception 'Expired budget accepted';exception when object_not_in_prerequisite_state then null;end;
if (select count(*) from public.recovery_funding_reservations)<>1 or exists(select 1 from public.scans where bounty_status is not null) or exists(select 1 from public.material_events where routing_action<>'OPERATOR_REVIEW') then raise exception 'Unexpected state change';end if;
end$$;
rollback;
