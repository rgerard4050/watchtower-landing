-- Staging only. Retain the historical payloads, acquisition log and cursor positions.
SET LOCAL lock_timeout = '3s';
DO $scope$
DECLARE j record;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('business_index.registry_tick')) OR
     EXISTS (SELECT FROM business_index.registry_cursor WHERE request_id IS NOT NULL)
  THEN RAISE EXCEPTION 'Wait for the outstanding registry request'; END IF;
  FOR j IN SELECT jobid FROM cron.job WHERE jobname IN
    ('watchtower-business-index-acquisition-staging','watchtower-business-index-website-staging')
  LOOP
    IF NOT cron.unschedule(j.jobid) THEN RAISE EXCEPTION 'Could not remove legacy job'; END IF;
  END LOOP;
END $scope$;
UPDATE business_index.registry_cursor SET enabled=false WHERE enabled;
ALTER TABLE business_index.registry_cursor ALTER COLUMN enabled SET DEFAULT false,
  ADD CONSTRAINT retired_registry_only CHECK (NOT enabled AND request_id IS NULL);
DROP FUNCTION IF EXISTS business_index.registry_tick();

-- Never trust a provider name alone. Require the reviewed publisher, policy and URL.
CREATE FUNCTION business_index.marion_source(p text, url text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
  SELECT CASE p
    WHEN 'fl-dbpr-marion-construction' THEN url='https://www2.myfloridalicense.com/sto/file_download/extracts/CONSTRUCTIONLICENSE_1.csv'
    WHEN 'fl-dbpr-marion-food' THEN url='https://www2.myfloridalicense.com/sto/file_download/extracts/hrfood5.csv'
    WHEN 'fl-sunbiz-marion' THEN url ~ '^https://sftp[.]floridados[.]gov/Public/doc/cor/[0-9]{8}c[.]txt$'
    ELSE false END
$$;
CREATE FUNCTION business_index.marion_check_acquisition() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,business_index AS $$
BEGIN
  IF marion_source(NEW.provider_key,NEW.source_url) IS NOT TRUE OR
     NEW.rights_at_collection IS DISTINCT FROM 'internal_only' OR
     NOT EXISTS (SELECT FROM ingest_providers p WHERE p.provider_key=NEW.provider_key
       AND p.jurisdiction='US-FL-12083' AND p.redistribution='internal_only'
       AND p.policy_version=NEW.policy_version) THEN
    RAISE EXCEPTION 'Only internal Marion DBPR and Sunbiz acquisitions are accepted';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business_index.marion_source(text,text),
  business_index.marion_check_acquisition() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER marion_only BEFORE INSERT ON business_index.ingest_acquisitions
  FOR EACH ROW EXECUTE FUNCTION business_index.marion_check_acquisition();

-- NOT VALID leaves history untouched. All new rows, including direct imports, are checked.
ALTER TABLE business_index.ingest_observations ADD CONSTRAINT marion_only CHECK ((
  verification='publisher_extract' AND
  CASE WHEN provider_key IN ('fl-dbpr-marion-food','fl-dbpr-marion-construction') THEN
      fact_kind='license_record' AND fact->>'county_code'='52'
      AND entity_key ~ '^us-fl:dbpr:[A-Z]{1,8}[0-9]{3,16}$'
      AND business_index.marion_source(provider_key,evidence_url)
    WHEN provider_key='fl-sunbiz-marion' THEN
      fact_kind='business_registration' AND fact->>'principal_state'='FL'
      AND fact->>'county_geoid'='12083' AND entity_key='us-fl:sunbiz:'||(fact->>'registration_id')
      AND business_index.marion_source(provider_key,evidence_url)
    ELSE false END) IS TRUE) NOT VALID;
