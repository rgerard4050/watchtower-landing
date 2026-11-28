-- Suspend intake and revaluation. Keep existing results and the estimate freshness check.
begin;
revoke execute on function public.operator_record_buyer_rate_import(uuid,text,text,text,text,jsonb),
  public.operator_saved_asset_valuation_context(uuid,uuid),
  public.operator_apply_saved_asset_valuation(uuid,uuid,uuid,bigint,uuid,numeric,text) from service_role;
notify pgrst, 'reload schema';
commit;
