-- Non-destructive suspension: disable WATCHTOWER_COMMODITY_EVIDENCE_ENABLED first.
-- Retain all historical evidence and lane constraints. No destructive rollback.
begin;
revoke execute on function public.operator_record_commodity_evidence_import(uuid,text,text,text,text,jsonb) from service_role;
commit;
