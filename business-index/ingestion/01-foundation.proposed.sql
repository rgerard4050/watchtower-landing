BEGIN;

-- Additive to the existing private Business Index. Apply only after review.
SET LOCAL search_path = business_index, pg_catalog;

CREATE TABLE ingest_providers (
  provider_key text PRIMARY KEY,
  jurisdiction text NOT NULL,
  authority text NOT NULL,
  policy_version text NOT NULL,
  redistribution text NOT NULL DEFAULT 'review_required'
    CHECK (redistribution IN ('review_required', 'internal_only', 'approved')),
  terms_url text CHECK (terms_url ~ '^https://')
);

CREATE TABLE ingest_acquisitions (
  acquisition_id text PRIMARY KEY CHECK (acquisition_id ~ '^[a-f0-9]{64}$'),
  provider_key text NOT NULL REFERENCES ingest_providers,
  source_url text NOT NULL CHECK (
    source_url ~ '^https://' OR source_url = 'urn:sha256:' || content_sha256
  ),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  byte_count bigint NOT NULL CHECK (byte_count >= 0),
  archive_key text NOT NULL CHECK (archive_key = content_sha256),
  collected_at timestamptz NOT NULL,
  source_date date NOT NULL,
  parser_version text NOT NULL,
  rights_at_collection text NOT NULL DEFAULT 'review_required'
    CHECK (rights_at_collection IN ('review_required', 'internal_only', 'approved')),
  policy_version text NOT NULL
);

CREATE TABLE ingest_entities (
  entity_key text PRIMARY KEY,
  entity_kind text NOT NULL CHECK (entity_kind IN
    ('candidate','registration','license','establishment','domain','parcel','permit','procurement','insurance'))
);

-- A staged profile, corporate registration, license and location keep distinct IDs.
CREATE TABLE ingest_profile_links (
  entity_key text NOT NULL REFERENCES ingest_entities,
  business_id bigint NOT NULL REFERENCES businesses(id),
  basis text NOT NULL CHECK (basis IN ('staging_registration_observation','manual')),
  PRIMARY KEY (entity_key, business_id)
);

CREATE TABLE ingest_observations (
  observation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fingerprint bytea NOT NULL UNIQUE,
  provider_key text NOT NULL REFERENCES ingest_providers,
  entity_key text REFERENCES ingest_entities,
  fact_kind text NOT NULL,
  fact jsonb NOT NULL CHECK (jsonb_typeof(fact) = 'object'),
  evidence_url text CHECK (evidence_url ~ '^https?://'),
  observed_on date NOT NULL,
  effective_on date,
  verification text NOT NULL CHECK (verification IN ('reported','publisher_extract'))
);
CREATE INDEX ingest_observation_history ON ingest_observations(entity_key, fact_kind, observed_on DESC);

CREATE TABLE ingest_evidence (
  acquisition_id text NOT NULL REFERENCES ingest_acquisitions,
  record_locator text NOT NULL,
  observation_id bigint NOT NULL REFERENCES ingest_observations,
  PRIMARY KEY (acquisition_id, record_locator, observation_id)
);
CREATE TABLE ingest_quarantine (
  acquisition_id text NOT NULL REFERENCES ingest_acquisitions,
  record_locator text NOT NULL,
  reason text NOT NULL,
  PRIMARY KEY (acquisition_id, record_locator)
);
CREATE TABLE ingest_review (
  review_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  observation_id bigint NOT NULL REFERENCES ingest_observations,
  reason text NOT NULL,
  UNIQUE (observation_id, reason)
);
CREATE TABLE ingest_review_decisions (
  decision_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  review_id bigint NOT NULL REFERENCES ingest_review,
  decided_at timestamptz NOT NULL DEFAULT now(),
  reviewer text NOT NULL CHECK (btrim(reviewer) <> ''),
  decision text NOT NULL CHECK (decision IN ('confirmed','rejected','deferred')),
  rationale text NOT NULL CHECK (btrim(rationale) <> '')
);

-- Only an operator-reviewed, explicitly reusable source can supply a preview.
CREATE TABLE ingest_profile_copy (
  business_id bigint PRIMARY KEY REFERENCES businesses(id),
  review_id bigint NOT NULL REFERENCES ingest_review,
  public_name text NOT NULL CHECK (length(public_name) BETWEEN 1 AND 160),
  public_slug text NOT NULL UNIQUE CHECK (public_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  industry text CHECK (length(industry) <= 80),
  city text CHECK (length(city) <= 80),
  region text CHECK (length(region) <= 80)
);
CREATE VIEW ingest_profile_preview WITH (security_invoker=true) AS
SELECT p.public_slug, p.public_name, p.industry, p.city, p.region,
       'noindex,nofollow'::text AS robots
FROM ingest_profile_copy p
JOIN ingest_review r USING (review_id)
JOIN ingest_observations o USING (observation_id)
JOIN ingest_providers s USING (provider_key)
WHERE s.redistribution = 'approved'
  AND EXISTS (SELECT 1 FROM ingest_profile_links l
              WHERE l.entity_key=o.entity_key AND l.business_id=p.business_id)
  AND EXISTS (SELECT 1 FROM ingest_evidence e JOIN ingest_acquisitions a USING (acquisition_id)
              WHERE e.observation_id=o.observation_id AND a.rights_at_collection='approved'
              AND a.policy_version=s.policy_version)
  AND (SELECT d.decision FROM ingest_review_decisions d WHERE d.review_id=r.review_id
       ORDER BY d.decision_id DESC LIMIT 1) = 'confirmed';

CREATE VIEW ingest_pending_reviews WITH (security_invoker=true) AS
SELECT r.*, o.entity_key, o.fact_kind, o.observed_on, o.evidence_url
FROM ingest_review r JOIN ingest_observations o USING (observation_id)
WHERE coalesce((SELECT decision FROM ingest_review_decisions d WHERE d.review_id=r.review_id
                ORDER BY decision_id DESC LIMIT 1), 'deferred') = 'deferred';

CREATE VIEW ingest_intelligence_history WITH (security_invoker=true) AS
SELECT o.*, l.business_id
FROM ingest_observations o LEFT JOIN ingest_profile_links l USING (entity_key);

-- Internal product inputs retain their source and verification labels.
CREATE VIEW ingest_product_inputs WITH (security_invoker=true) AS
SELECT CASE
  WHEN fact_kind LIKE 'registration_%' THEN 'business_registration'
  WHEN fact_kind LIKE 'license_%' THEN 'contractor_licensing'
  WHEN fact_kind LIKE 'reported_website_%' THEN 'website_intelligence'
  WHEN fact_kind IN ('commercial_opportunity','audit_opportunity') THEN 'commercial_opportunity'
  WHEN fact_kind IN ('reported_location','establishment','property_research','parcel','permit')
    THEN 'property_and_establishments'
  WHEN fact_kind = 'procurement' THEN 'procurement'
  WHEN fact_kind = 'insurance' THEN 'insurance_review'
  ELSE 'verification_history'
END AS product_area, h.*
FROM ingest_intelligence_history h;

CREATE FUNCTION ingest_preserve_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Ingestion history is append-only';
END
$$;

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    'ingest_providers','ingest_acquisitions','ingest_entities','ingest_profile_links',
    'ingest_observations','ingest_evidence','ingest_quarantine','ingest_review',
    'ingest_review_decisions','ingest_profile_copy'
  ] LOOP
    EXECUTE format('ALTER TABLE business_index.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('REVOKE ALL ON business_index.%I FROM PUBLIC, anon, authenticated', name);
    IF name IN ('ingest_acquisitions','ingest_entities','ingest_observations','ingest_evidence',
                'ingest_quarantine','ingest_review','ingest_review_decisions') THEN
      EXECUTE format('CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE
                      ON business_index.%I FOR EACH STATEMENT
                      EXECUTE FUNCTION business_index.ingest_preserve_history()', name);
    END IF;
  END LOOP;
END
$$;

REVOKE ALL ON ingest_profile_preview, ingest_pending_reviews, ingest_intelligence_history, ingest_product_inputs
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION ingest_preserve_history() FROM PUBLIC, anon, authenticated;

-- Local/operator invocation only. Chunk retries reuse both observation and source locator.
CREATE FUNCTION ingest_append(acq text, rows jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, business_index AS $$
DECLARE
  provider text;
  row_data jsonb;
  fingerprint_value bytea;
  obs bigint;
  entity text;
  kind text;
BEGIN
  SELECT provider_key INTO STRICT provider FROM ingest_acquisitions WHERE acquisition_id=acq;
  FOR row_data IN SELECT value FROM jsonb_array_elements(rows) LOOP
    IF row_data ? 'error' THEN
      INSERT INTO ingest_quarantine VALUES (acq,row_data->>'locator',row_data->>'error')
      ON CONFLICT DO NOTHING;
      CONTINUE;
    END IF;
    entity := row_data->>'entity';
    kind := row_data->>'kind';
    IF entity IS NOT NULL THEN
      INSERT INTO ingest_entities VALUES (entity,row_data->>'entity_kind') ON CONFLICT DO NOTHING;
    END IF;
    fingerprint_value := sha256(convert_to(jsonb_build_array(provider,
      row_data - ARRAY['locator','review','staging_id'])::text,'UTF8'));
    INSERT INTO ingest_observations(fingerprint,provider_key,entity_key,fact_kind,fact,
                                    evidence_url,observed_on,effective_on,verification)
    VALUES (fingerprint_value,provider,entity,kind,row_data->'fact',row_data->>'url',
            (row_data->>'date')::date,(row_data->>'effective')::date,row_data->>'verification')
    ON CONFLICT DO NOTHING RETURNING observation_id INTO obs;
    IF obs IS NULL THEN
      SELECT observation_id INTO STRICT obs FROM ingest_observations WHERE fingerprint=fingerprint_value;
    END IF;
    INSERT INTO ingest_evidence VALUES(acq,row_data->>'locator',obs) ON CONFLICT DO NOTHING;
    IF row_data ? 'staging_id' THEN
      INSERT INTO ingest_profile_links VALUES(entity,(row_data->>'staging_id')::bigint,
                                              'staging_registration_observation') ON CONFLICT DO NOTHING;
    END IF;
    IF row_data ? 'review' THEN
      INSERT INTO ingest_review(observation_id,reason) VALUES(obs,row_data->>'review') ON CONFLICT DO NOTHING;
    END IF;
    IF entity IS NOT NULL AND kind IN ('registration_status','license_status') THEN
      INSERT INTO ingest_review(observation_id,reason)
      SELECT o.observation_id, 'conflicting_status_same_date'
      FROM ingest_observations o JOIN ingest_observations cur ON cur.observation_id=obs
      WHERE o.entity_key=entity AND o.fact_kind=kind
        AND coalesce(o.effective_on,o.observed_on)=coalesce(cur.effective_on,cur.observed_on)
        AND (o.fact IS DISTINCT FROM cur.fact OR (o.observation_id=obs AND EXISTS (
          SELECT 1 FROM ingest_observations other
          WHERE other.entity_key=entity AND other.fact_kind=kind
            AND coalesce(other.effective_on,other.observed_on)=coalesce(cur.effective_on,cur.observed_on)
            AND other.fact IS DISTINCT FROM cur.fact
        )))
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
END
$$;
REVOKE ALL ON FUNCTION ingest_append(text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
