begin;
select pg_advisory_xact_lock(hashtext('business_index.registry_tick'));
update business_index.registry_cursor set enabled=false;
do $$
begin
 if business_index.registry_tick()<>'idle' then raise exception 'disable failed'; end if;
 update business_index.registry_cursor set enabled=true,next_offset=24000;
 if business_index.registry_tick()<>'idle' then raise exception 'ceiling failed'; end if;
 update business_index.registry_cursor set next_offset=12250,request_id=-1,requested_at=now()-interval '12 minutes',failures=2 where provider_key='ny-dos-active-corporations';
 if business_index.registry_tick() not like 'held %' then raise exception 'timeout not held'; end if;
 if not exists(select from business_index.registry_cursor where provider_key='ny-dos-active-corporations' and failures=3 and next_offset=12250 and request_id is null) then raise exception 'cursor moved'; end if;
 if business_index.registry_tick()<>'idle' then raise exception 'retry limit failed'; end if;
end$$;
select true as pause_ceiling_timeout_retry_passed;
rollback;
