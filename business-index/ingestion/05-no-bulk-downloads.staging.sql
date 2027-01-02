-- No mixed-county downloads. Only prefiltered Marion files are accepted.
DO $scope$
DECLARE j record;
BEGIN
  FOR j IN SELECT jobid FROM cron.job WHERE jobname IN
    ('watchtower-marion-dbpr-food-staging','watchtower-marion-dbpr-construction-staging')
  LOOP
    IF NOT cron.unschedule(j.jobid) THEN RAISE EXCEPTION 'Could not remove bulk job'; END IF;
  END LOOP;
END $scope$;
