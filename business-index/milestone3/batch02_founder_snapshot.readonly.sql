-- Run only with the owner-authorized client for Watchtower staging mxfpeayghriqoctjzqlz.
WITH profiles AS (
  SELECT b.slug, b.display_name, b.category AS industry,
         coalesce(b.city, 'Unknown') AS city, b.publication_state,
         registration.registration_id, registration.registry_url,
         registration.evidence_status AS verification_state,
         CASE WHEN website_source.id IS NOT NULL THEN
           jsonb_build_object('website_evidence', website_source.url) END AS association
  FROM business_index.businesses b
  LEFT JOIN LATERAL (
    SELECT o.value->>'registration_id' AS registration_id, s.url AS registry_url,
           o.evidence_status
    FROM business_index.observations o
    JOIN business_index.sources s ON s.id=o.source_id AND s.business_id=b.id
    WHERE o.business_id=b.id AND o.field='fl_registration'
      AND s.source_type='florida_division_of_corporations'
    ORDER BY o.id DESC LIMIT 1
  ) registration ON true
  LEFT JOIN business_index.website_targets t ON t.business_id=b.id
  LEFT JOIN business_index.sources website_source ON website_source.id=t.association_source_id
    AND website_source.business_id=b.id
  WHERE b.publication_state='draft'
), recent_runs AS (
  SELECT p.slug, r.state, r.started_at, r.request_count
  FROM business_index.website_runs r
  JOIN business_index.businesses b ON b.id=r.business_id
  JOIN profiles p USING (slug)
  ORDER BY r.started_at DESC LIMIT 100
), scheduled_job AS (
  SELECT jobid, schedule, active FROM cron.job WHERE jobname='watchtower-business-index-website-staging'
), recent_cron AS (
  SELECT d.start_time, d.status FROM cron.job_run_details d JOIN scheduled_job j USING (jobid)
  ORDER BY d.start_time DESC LIMIT 20
), batch AS (
  SELECT observation_id, fact_kind, fact FROM business_index.ingest_observations WHERE provider_key='gemini-batch-02'
), batch_reviews AS (
  SELECT r.review_id, latest.decision, latest.rationale,
         coalesce(b.fact->>'title', b.fact->>'legal_name', b.fact->>'license_number',
                  b.fact->>'registration_id', b.fact->>'watchtower_id') AS subject
  FROM business_index.ingest_review r JOIN batch b USING (observation_id)
  LEFT JOIN LATERAL (
    SELECT decision, rationale FROM business_index.ingest_review_decisions d
    WHERE d.review_id=r.review_id ORDER BY decision_id DESC LIMIT 1
  ) latest ON true
)
SELECT jsonb_build_object(
  'project','mxfpeayghriqoctjzqlz', 'at',statement_timestamp(),
  'profiles',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.display_name) FROM profiles p),'[]'::jsonb),
  'runs',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.started_at DESC) FROM recent_runs r),'[]'::jsonb),
  'cron',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.start_time DESC) FROM recent_cron c),'[]'::jsonb),
  'targets',(SELECT count(*) FROM business_index.website_targets),
  'schedule',coalesce((SELECT schedule || CASE WHEN active THEN ' (active)' ELSE ' (inactive)' END
                       FROM scheduled_job),'not scheduled'),
  'batch02',(SELECT jsonb_build_object(
    'observations',count(*),
    'verification_deltas',count(*) FILTER (WHERE fact_kind='reported_verification_delta'),
    'registration_observations',count(*) FILTER (WHERE fact_kind IN ('registration_identity','registration_status')),
    'license_observations',count(*) FILTER (WHERE fact_kind='license_record'),
    'track_signals',count(*) FILTER (WHERE fact_kind='reported_track_signal'),
    'pending_reviews',(SELECT count(*) FROM business_index.ingest_pending_reviews r JOIN batch b USING (observation_id)),
    'review_results',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.review_id) FROM batch_reviews r),'[]'::jsonb)
  ) FROM batch)
) AS snapshot;
