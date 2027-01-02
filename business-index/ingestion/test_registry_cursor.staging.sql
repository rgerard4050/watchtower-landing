DO $$ BEGIN
 IF EXISTS (SELECT FROM business_index.registry_cursor WHERE enabled OR request_id IS NOT NULL)
    OR to_regprocedure('business_index.registry_tick()') IS NOT NULL
    OR EXISTS (SELECT FROM cron.job WHERE jobname IN ('watchtower-business-index-acquisition-staging',
       'watchtower-business-index-website-staging','watchtower-marion-dbpr-food-staging',
       'watchtower-marion-dbpr-construction-staging'))
 THEN RAISE EXCEPTION 'Retired acquisition is active'; END IF;
END $$;
