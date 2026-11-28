begin;
-- Return queue submission to the prior behavior and preserve the evidence trail.
drop trigger if exists resident_sync_saved_secondary_evidence on public.scan_capture_analyses;
revoke execute on function public.resident_claim_secondary_review_target(uuid) from service_role;
drop function public.resident_queue_secondary_review(uuid,uuid,jsonb,text[]);
alter function public.resident_queue_secondary_review_v1(uuid,uuid,jsonb,text[]) rename to resident_queue_secondary_review;
grant execute on function public.resident_queue_secondary_review(uuid,uuid,jsonb,text[]) to service_role;
drop function public.resident_finish_secondary_review(uuid,uuid,jsonb,boolean);
alter function public.resident_finish_secondary_review_v1(uuid,uuid,jsonb,boolean) rename to resident_finish_secondary_review;
grant execute on function public.resident_finish_secondary_review(uuid,uuid,jsonb,boolean) to service_role;
notify pgrst,'reload schema';
commit;
