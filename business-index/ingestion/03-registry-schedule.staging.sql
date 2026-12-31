-- Historical installation retired. No network function or job may be created.
DO $$ BEGIN RAISE EXCEPTION 'Bulk acquisition retired. Use prefiltered Marion input.'; END $$;
