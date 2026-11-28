-- Disable the Preview flag and scheduled worker first. Keep all requests, evidence and completed decisions.
begin;
revoke execute on function public.resident_queue_secondary_review(uuid,uuid,jsonb,text[]),
  public.resident_claim_secondary_review(),public.resident_finish_secondary_review(uuid,uuid,jsonb,boolean),
  public.resident_attach_secondary_evidence(uuid,uuid,text),public.operator_resolve_resident_request(uuid,uuid,text),
  public.resident_review_activity(uuid,uuid),public.resident_ack_review_activity(uuid,uuid,text,text),
  public.operator_secondary_exceptions(uuid),public.operator_close_secondary_exception(uuid,uuid,text,text)
  from service_role;
notify pgrst,'reload schema';
commit;
