-- Suspend approved offer issuance and threshold eligibility while retaining evidence and approvals.
begin;
revoke execute on function public.resident_capture_approved_valuation(uuid,uuid,uuid,text,text) from service_role;
update public.resident_capture_valuation_inputs set revoked_at = greatest(now(), approved_at) where revoked_at is null;
notify pgrst, 'reload schema';
commit;
