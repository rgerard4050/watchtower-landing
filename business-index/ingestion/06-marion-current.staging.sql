-- Private working set. No historical deletes, rewrites, or changes to review decisions.
SET LOCAL lock_timeout='4s';
LOCK TABLE business_index.ingest_observations IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE business_index.marion_current (
  provider_key text NOT NULL REFERENCES business_index.ingest_providers,
  entity_key text NOT NULL REFERENCES business_index.ingest_entities,
  fact_kind text NOT NULL,
  observation_id bigint UNIQUE NOT NULL REFERENCES business_index.ingest_observations,
  first_seen timestamptz NOT NULL,
  last_seen timestamptz NOT NULL,
  source_on date NOT NULL,
  PRIMARY KEY (provider_key,entity_key,fact_kind),
  CHECK (first_seen<=last_seen),
  CHECK ((provider_key IN ('fl-dbpr-marion-food','fl-dbpr-marion-construction')
          AND fact_kind='license_record') OR
         (provider_key='fl-sunbiz-marion' AND fact_kind='business_registration'))
);
CREATE TABLE business_index.marion_changes (
  observation_id bigint PRIMARY KEY REFERENCES business_index.ingest_observations,
  previous_id bigint NOT NULL REFERENCES business_index.ingest_observations,
  delta jsonb NOT NULL CHECK (jsonb_typeof(delta)='object' AND delta<>'{}'::jsonb),
  CHECK (previous_id<>observation_id)
);
ALTER TABLE business_index.marion_current ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_index.marion_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON business_index.marion_current,business_index.marion_changes FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION business_index.marion_diff(a jsonb,b jsonb) RETURNS jsonb
  LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
  SELECT coalesce(jsonb_object_agg(k,jsonb_build_object('from',a->k,'to',b->k)),'{}'::jsonb)
  FROM jsonb_object_keys(a||b) AS keys(k) WHERE a->k IS DISTINCT FROM b->k
$$;
REVOKE ALL ON FUNCTION business_index.marion_diff(jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- One pass on the three permitted feeds. Keep the first review for a run of identical checks.
-- Existing Sunbiz records are retained for reconciliation. A missing county proof prevents retrieval.
WITH eligible AS (
  SELECT o.observation_id,o.entity_key,o.provider_key,o.fact_kind,o.fact,o.observed_on,
         min(a.collected_at) AS first_ts,max(a.collected_at) AS last_ts
    FROM business_index.ingest_observations o
    JOIN business_index.ingest_providers p USING(provider_key)
    JOIN business_index.ingest_evidence e USING(observation_id)
    JOIN business_index.ingest_acquisitions a USING(acquisition_id,provider_key)
   WHERE p.jurisdiction='US-FL-12083' AND o.verification='publisher_extract'
     AND business_index.marion_source(o.provider_key,a.source_url)
     AND ((o.provider_key IN ('fl-dbpr-marion-food','fl-dbpr-marion-construction')
           AND o.fact->>'county_code'='52' AND o.fact_kind='license_record')
       OR (o.provider_key='fl-sunbiz-marion' AND o.fact_kind='business_registration'
           AND o.entity_key='us-fl:sunbiz:'||(o.fact->>'registration_id')
           AND coalesce(nullif(o.fact->>'principal_state',''),'FL')='FL'
           AND coalesce(o.fact->>'county_geoid','12083')='12083'))
   GROUP BY o.observation_id
), history AS (
  SELECT *,lag(observation_id) OVER w AS prior_id, lag(fact) OVER w AS prior_fact,
       min(first_ts) OVER key_group AS started, max(last_ts) OVER key_group AS checked,
       max(observed_on) OVER key_group AS most_recent
    FROM eligible
  WINDOW key_group AS (PARTITION BY provider_key,entity_key,fact_kind),
          w AS (key_group ORDER BY observed_on,last_ts,observation_id)
), events AS (
  SELECT * FROM history WHERE prior_fact IS DISTINCT FROM fact
), changes AS (
  INSERT INTO business_index.marion_changes(observation_id,previous_id,delta)
  SELECT observation_id,prior_id,business_index.marion_diff(prior_fact,fact) FROM events WHERE prior_id IS NOT NULL
)
INSERT INTO business_index.marion_current
SELECT DISTINCT ON (provider_key,entity_key,fact_kind) provider_key,entity_key,fact_kind,observation_id,started,checked,most_recent
FROM events ORDER BY provider_key,entity_key,fact_kind,observed_on DESC,last_ts DESC,observation_id DESC;

CREATE OR REPLACE VIEW business_index.ingest_intelligence_history WITH (security_invoker=true) AS
SELECT o.observation_id,o.fingerprint,o.provider_key,o.entity_key,o.fact_kind,o.fact,o.evidence_url,
       o.observed_on,o.effective_on,o.verification,l.business_id
  FROM business_index.marion_current c
  JOIN business_index.ingest_observations o USING (observation_id,entity_key,provider_key,fact_kind)
  LEFT JOIN business_index.ingest_profile_links l ON l.entity_key=c.entity_key;
-- ingest_product_inputs already derives exclusively from this view.
CREATE OR REPLACE VIEW business_index.ingest_pending_reviews WITH (security_invoker=true) AS
SELECT r.review_id,r.observation_id,r.reason,c.entity_key,c.fact_kind,o.observed_on,o.evidence_url
  FROM business_index.marion_current c
  JOIN business_index.ingest_observations o USING(observation_id,entity_key,provider_key,fact_kind)
  JOIN business_index.ingest_review r USING(observation_id)
 WHERE coalesce((SELECT d.decision FROM business_index.ingest_review_decisions d
     WHERE d.review_id=r.review_id ORDER BY d.decision_id DESC LIMIT 1),'deferred')='deferred';
CREATE OR REPLACE VIEW business_index.ingest_profile_preview WITH (security_invoker=true) AS
 SELECT p.public_slug,
    p.public_name,
    p.industry,
    p.city,
    p.region,
    'noindex,nofollow'::text AS robots
   FROM business_index.ingest_profile_copy p
     JOIN business_index.ingest_review r USING (review_id)
     JOIN business_index.marion_current o USING (observation_id)
     JOIN business_index.ingest_providers s USING (provider_key)
  WHERE s.redistribution = 'approved'::text AND (EXISTS ( SELECT 1
           FROM business_index.ingest_profile_links l
          WHERE l.entity_key = o.entity_key AND l.business_id = p.business_id)) AND (EXISTS ( SELECT 1
           FROM business_index.ingest_evidence e
             JOIN business_index.ingest_acquisitions a USING (acquisition_id)
          WHERE e.observation_id = o.observation_id AND a.rights_at_collection = 'approved'::text AND a.policy_version = s.policy_version)) AND (( SELECT d.decision
           FROM business_index.ingest_review_decisions d
          WHERE d.review_id = r.review_id
          ORDER BY d.decision_id DESC
         LIMIT 1)) = 'confirmed'::text;
DO $test$ BEGIN
  IF NOT EXISTS (SELECT FROM business_index.marion_current)
  OR EXISTS(SELECT FROM business_index.ingest_product_inputs WHERE provider_key NOT IN
    ('fl-dbpr-marion-food','fl-dbpr-marion-construction','fl-sunbiz-marion'))
  OR EXISTS(SELECT FROM business_index.ingest_profile_preview)
  THEN RAISE EXCEPTION 'Private projection invariant failed'; END IF;
END $test$;
