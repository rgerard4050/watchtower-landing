CREATE OR REPLACE FUNCTION public.resident_collection_history()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF auth.uid() IS NULL OR COALESCE((auth.jwt()->>'is_anonymous')::boolean,false) THEN
 RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Resident authentication required.';
 END IF;
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('collectionId',c.id,'status',c.status,'itemCount',c.item_count,'createdAt',c.created_at,'stagedAt',c.staged_at,'estimatedResidentDollars',CASE WHEN c.status='STAGED_LOCKED' THEN e.resident_offer_usd ELSE round(public.resident_collection_release_gross(c.id)*0.30,2) END,'fundingReady',false) ORDER BY c.created_at DESC) FROM public.scan_collections c LEFT JOIN public.scan_offer_estimates_private e ON e.scan_id=c.staged_scan_id WHERE c.resident_user_id=auth.uid()),'[]'::jsonb);
END; $$;
REVOKE ALL ON FUNCTION public.resident_collection_history() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.resident_collection_history() TO authenticated;
NOTIFY pgrst,'reload schema';
