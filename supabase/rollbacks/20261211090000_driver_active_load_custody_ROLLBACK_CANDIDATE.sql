-- Watchtower Active Load staging rollback CANDIDATE — 2026-12-16
-- NOT APPROVED FOR EXECUTION. Target: staging project mxfpeayghriqoctjzqlz ONLY.
-- Applicable ONLY if migration 20261211090000_driver_active_load_custody.sql
-- was installed and ALL new custody tables are EMPTY.
-- If any Active Load, intake-material or event records exist, STOP: construct a
-- separately reviewed compensating migration preserving custody history.
-- Restores pre-migration explicit service_role privileges verified 2026-12-16.
BEGIN;

DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM public.driver_active_loads LIMIT 1)
     OR EXISTS (SELECT 1 FROM public.driver_active_load_items LIMIT 1)
     OR EXISTS (SELECT 1 FROM public.driver_active_load_item_evidence LIMIT 1)
     OR EXISTS (SELECT 1 FROM public.active_load_events LIMIT 1)
     OR EXISTS (SELECT 1 FROM public.intake_materials LIMIT 1)
  THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED: Active Load custody data exists. Preserve history and create a compensating migration.';
  END IF;
END;
$guard$;

DROP TRIGGER record_active_load_after_verified_pickup ON public.jobs;
DROP FUNCTION public.record_active_load_after_verified_pickup();
DROP FUNCTION public.receive_driver_active_load(uuid,uuid,numeric,numeric,text,text,uuid);

DROP TABLE public.intake_materials;
DROP TABLE public.active_load_events;
DROP TABLE public.driver_active_load_item_evidence;
DROP TABLE public.driver_active_load_items;
DROP TABLE public.driver_active_loads;

DROP FUNCTION public.reject_active_load_history_mutation();

ALTER TABLE public.jobs DROP CONSTRAINT jobs_id_scan_driver_identity_key;
ALTER TABLE public.scan_collection_items DROP CONSTRAINT scan_collection_items_id_collection_key;
ALTER TABLE public.scan_collections DROP CONSTRAINT scan_collections_id_staged_scan_key;

GRANT INSERT, UPDATE, DELETE ON public.job_pickup_evidence TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_pilot_job_custody(bigint,uuid,numeric,numeric,numeric,bigint) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;