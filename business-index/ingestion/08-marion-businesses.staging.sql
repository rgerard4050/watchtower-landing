-- Internal only. Exact construction license keys must match an already retained directory ID.
-- Do not infer a license-holder relationship by name, phone, address or proximity.
CREATE TABLE business_index.marion_directory_match (
  entity_key text PRIMARY KEY REFERENCES business_index.ingest_entities,
  public_id text NOT NULL CHECK (public_id LIKE 'place-%'),
  display_name text NOT NULL CHECK (btrim(display_name)<>''),
  service_area text NOT NULL CHECK (service_area LIKE '%Marion County, FL'),
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$')
);
ALTER TABLE business_index.marion_directory_match ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON business_index.marion_directory_match FROM PUBLIC,anon,authenticated,service_role;

CREATE VIEW business_index.marion_business_search WITH (security_invoker=true) AS
WITH current_facts AS (
  SELECT c.provider_key,c.entity_key,c.last_seen,o.fact, rev.decision,rev.decided_at
  FROM business_index.marion_current c
  JOIN business_index.ingest_observations o USING (observation_id,entity_key,provider_key,fact_kind)
  JOIN business_index.ingest_providers p ON p.provider_key=c.provider_key
  LEFT JOIN LATERAL (
    SELECT d.decision,d.decided_at FROM business_index.ingest_review r
    JOIN business_index.ingest_review_decisions d USING(review_id)
    WHERE r.observation_id=c.observation_id ORDER BY d.decision_id DESC LIMIT 1
  ) rev ON true
  WHERE p.jurisdiction='US-FL-12083' AND p.redistribution='internal_only'
    AND o.verification='publisher_extract' AND rev.decision IS DISTINCT FROM 'rejected'
), dbpr AS (
  SELECT m.public_id AS business_key, min(m.display_name) AS name, NULL::text AS address,
    jsonb_agg(DISTINCT jsonb_build_object('type',f.fact->>'occupation',
        'primary',f.fact->>'primary_status','secondary',f.fact->>'secondary_status',
        'expires',f.fact->>'expires') ORDER BY jsonb_build_object('type',f.fact->>'occupation',
        'primary',f.fact->>'primary_status','secondary',f.fact->>'secondary_status',
        'expires',f.fact->>'expires')) AS license_status,
    min(m.service_area) AS service_area,'Florida DBPR'::text AS source_attribution,
    min(f.last_seen) AS last_checked,
    CASE WHEN bool_and(coalesce(f.decision='confirmed',false)) THEN min(f.decided_at) END AS last_verified
  FROM current_facts f JOIN business_index.marion_directory_match m USING(entity_key)
  WHERE f.provider_key='fl-dbpr-marion-construction' AND f.fact->>'county_code'='52'
  GROUP BY m.public_id HAVING count(DISTINCT m.display_name)=1 AND count(DISTINCT m.service_area)=1
), registrations AS (
  SELECT f.entity_key AS business_key, f.fact->>'legal_name' AS name,
    concat_ws(', ',f.fact->>'principal_address',f.fact->>'principal_city','FL') AS address,
    NULL::jsonb AS license_status, NULL::text AS service_area,
    'Florida Sunbiz'::text AS source_attribution, f.last_seen AS last_checked,
    CASE WHEN f.decision='confirmed' THEN f.decided_at END AS last_verified
  FROM current_facts f WHERE f.provider_key='fl-sunbiz-marion'
    AND f.fact->>'county_geoid'='12083' AND f.fact->>'principal_state'='FL'
    AND nullif(btrim(f.fact->>'legal_name'),'') IS NOT NULL
    AND nullif(btrim(f.fact->>'principal_address'),'') IS NOT NULL
), candidates AS (
  SELECT * FROM dbpr UNION ALL SELECT * FROM registrations
), ranked AS (
  SELECT *, count(*) OVER (PARTITION BY lower(regexp_replace(btrim(name),'\s+',' ','g'))) AS name_count
    FROM candidates
)
SELECT business_key,name,address,license_status,service_area,source_attribution,last_checked,last_verified
FROM ranked WHERE name_count=1;
REVOKE ALL ON business_index.marion_business_search FROM PUBLIC,anon,authenticated,service_role;
