-- Owner-only test. Replays real checks and changes under a rolled-back transaction.
BEGIN;
SET LOCAL search_path=pg_catalog,business_index;
DO $test$
DECLARE g record; d record; r jsonb; item jsonb;
  n int:=0; changes int:=0; before_counts bigint[]; rechecks int:=0;
BEGIN
  IF EXISTS (SELECT FROM cron.job WHERE jobname IN
    ('watchtower-business-index-acquisition-staging','watchtower-business-index-website-staging',
     'watchtower-marion-dbpr-food-staging','watchtower-marion-dbpr-construction-staging'))
    OR to_regprocedure('business_index.registry_tick()') IS NOT NULL
    OR EXISTS (SELECT FROM registry_cursor WHERE enabled OR request_id IS NOT NULL)
    OR EXISTS (SELECT FROM ingest_product_inputs WHERE provider_key NOT IN
      ('fl-dbpr-marion-construction','fl-dbpr-marion-food','fl-sunbiz-marion'))
    OR EXISTS (SELECT FROM ingest_pending_reviews r LEFT JOIN marion_current c USING(observation_id)
       WHERE c.observation_id IS NULL)
    OR EXISTS (SELECT FROM ingest_profile_preview)
    OR EXISTS (SELECT FROM ingest_providers p WHERE p.jurisdiction<>'US-FL-12083'
        AND marion_source(p.provider_key,p.terms_url))
    THEN RAISE EXCEPTION 'Scope leak'; END IF;
  SELECT ARRAY[(SELECT count(*) FROM ingest_observations),(SELECT count(*) FROM ingest_review),
      (SELECT count(*) FROM ingest_evidence),(SELECT count(*) FROM ingest_acquisitions)] INTO before_counts;
  FOR g IN
    SELECT c.provider_key AS src,o.evidence_url AS url,c.source_on AS day,
       jsonb_agg(jsonb_build_object('locator','line:'||c.observation_id,'entity',c.entity_key,
         'entity_kind','license','verification',o.verification,'kind',o.fact_kind,
         'date',c.source_on,'url',o.evidence_url,'fact',o.fact)) AS batch
    FROM marion_current c JOIN ingest_observations o USING(observation_id)
    WHERE c.provider_key IN ('fl-dbpr-marion-food','fl-dbpr-marion-construction')
    GROUP BY 1,2,3
  LOOP
    r:=marion_apply(g.src,g.url,g.day,statement_timestamp(),g.batch);
    IF (r->>'unchanged')::int<>jsonb_array_length(g.batch) OR
       EXISTS(SELECT FROM marion_current WHERE provider_key=g.src AND source_on=g.day
         AND last_seen<>statement_timestamp()) THEN RAISE EXCEPTION 'Recheck failed %', r; END IF;
    n:=n+jsonb_array_length(g.batch);
  END LOOP;
  IF before_counts<>ARRAY[(SELECT count(*) FROM ingest_observations),(SELECT count(*) FROM ingest_review),
      (SELECT count(*) FROM ingest_evidence),(SELECT count(*) FROM ingest_acquisitions)]
  THEN RAISE EXCEPTION 'A repeat created a receipt, observation, evidence link or review'; END IF;

  -- Recreate the prior pointer for an authentic transition, then replay the same check twice.
  FOR d IN
    SELECT m.*,x.provider_key AS src,x.entity_key AS k,x.fact,x.fact_kind,x.verification,
      x.evidence_url AS url,x.observed_on AS day,b.observed_on AS old_day,a.collected_at AS ts,
      a.acquisition_id AS aid,e.record_locator AS locator,ba.collected_at AS prev_ts
    FROM marion_changes m JOIN ingest_observations x USING(observation_id)
    JOIN ingest_observations b ON b.observation_id=m.previous_id
    JOIN ingest_evidence e ON e.observation_id=x.observation_id
    JOIN ingest_acquisitions a ON a.acquisition_id=e.acquisition_id
    JOIN ingest_evidence be ON be.observation_id=b.observation_id
    JOIN ingest_acquisitions ba ON ba.acquisition_id=be.acquisition_id
    WHERE x.provider_key='fl-dbpr-marion-food' AND a.collected_at>ba.collected_at
      AND a.source_date=x.observed_on AND a.parser_version='dbpr-food:marion-v1'
    ORDER BY x.observation_id LIMIT 3
  LOOP
    UPDATE marion_current SET observation_id=d.previous_id,source_on=d.old_day,last_seen=d.prev_ts
       WHERE provider_key=d.src AND entity_key=d.k;
    item:=jsonb_build_array(jsonb_build_object('locator',d.locator,'entity',d.k,
      'entity_kind','license','verification',d.verification,'kind',d.fact_kind,
      'date',d.day,'url',d.url,'fact',d.fact));
    PERFORM ingest_append(d.aid,item);
    PERFORM ingest_append(d.aid,item);
    IF NOT EXISTS(SELECT FROM marion_current c JOIN marion_changes m USING(observation_id)
      WHERE c.entity_key=d.k AND c.provider_key=d.src AND m.previous_id=d.previous_id
        AND m.delta=d.delta AND c.observation_id<>d.observation_id)
    THEN RAISE EXCEPTION 'Incorrect delta'; END IF;
    changes:=changes+1;
  END LOOP;
  IF n=0 OR changes=0 OR (SELECT count(*) FROM ingest_observations)<>before_counts[1]+changes
     OR (SELECT count(*) FROM ingest_review)<>before_counts[2]+changes
     OR (SELECT count(*) FROM ingest_evidence)<>before_counts[3]+changes
  THEN RAISE EXCEPTION 'Event totals failed'; END IF;
  PERFORM set_config('marion.results',jsonb_build_object('repeat_checks',n,'repeat_inserts',0,
    'real_changes_replayed',changes,'delta_rows',changes,'new_reviews',changes,'retry_inserts',0)::text,true);
END $test$;
SELECT current_setting('marion.results')::jsonb AS test_result;
ROLLBACK;
