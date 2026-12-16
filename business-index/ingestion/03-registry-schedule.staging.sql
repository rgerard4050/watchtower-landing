-- After validating a single provider through registry_tick in staging only.
begin;
update business_index.registry_cursor set enabled=true;
select cron.schedule('watchtower-business-index-acquisition-staging','3,23,53 * * * *','select business_index.registry_tick()');
commit;
-- Pause without discarding evidence or offsets:
-- select cron.unschedule('watchtower-business-index-acquisition-staging');
-- update business_index.registry_cursor set enabled=false;
