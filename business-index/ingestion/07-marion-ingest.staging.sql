-- All new inputs are local, prefiltered publisher extracts. No HTTP access or new grants.
-- Any invalid row rejects its entire transaction. Concurrent writes serialize per feed.
CREATE FUNCTION business_index.marion_apply(
  src text, origin text, as_of date, checked timestamptz, batch jsonb, existing_acq text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,business_index AS $$
DECLARE
  item jsonb; payload jsonb; last_fact jsonb; diff jsonb;
  k text; kind text; category text; reason text; locator text;
  cur marion_current%ROWTYPE; prior bigint; oid_new bigint;
  digest text; aid text:=existing_acq; fingerprint_value bytea;
  new_count int:=0; changed_count int:=0; same_count int:=0; stale_count int:=0;
BEGIN
  IF marion_source(src,origin) IS NOT TRUE OR as_of IS NULL OR checked IS NULL
     OR NOT isfinite(checked) OR NOT isfinite(as_of) OR checked>clock_timestamp()
     OR as_of>(checked AT TIME ZONE 'UTC')::date OR jsonb_typeof(batch) IS DISTINCT FROM 'array'
     OR jsonb_array_length(batch) NOT BETWEEN 1 AND 20000
     OR NOT EXISTS(SELECT FROM ingest_providers p WHERE p.provider_key=src
          AND jurisdiction='US-FL-12083' AND redistribution='internal_only' AND policy_version='marion-local-v1')
  THEN RAISE EXCEPTION 'Invalid Marion source, date or batch'; END IF;
  IF aid IS NOT NULL AND NOT EXISTS(SELECT FROM ingest_acquisitions a
       WHERE a.acquisition_id=aid AND a.provider_key=src AND a.source_url=origin
       AND a.collected_at=checked AND a.source_date=as_of AND a.rights_at_collection='internal_only'
       AND a.policy_version='marion-local-v1') THEN RAISE EXCEPTION 'Acquisition mismatch'; END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(batch) b GROUP BY b->>'entity' HAVING count(*)>1)
     OR EXISTS(SELECT FROM jsonb_array_elements(batch) b GROUP BY b->>'locator' HAVING count(*)>1)
  THEN RAISE EXCEPTION 'Duplicate source key or locator in batch'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('business_index.marion'),hashtext(src));
  IF src='fl-sunbiz-marion' THEN
    kind:='business_registration'; category:='registration'; reason:='verify_operating_location_separately';
  ELSE
    kind:='license_record'; category:='license'; reason:='verify_license_and_holder_relationship';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(batch) ORDER BY value->>'entity' LOOP
    k:=item->>'entity'; payload:=item->'fact'; locator:=item->>'locator';
    IF k IS NULL OR jsonb_typeof(payload) IS DISTINCT FROM 'object' OR
       coalesce(locator,'') !~ '^[A-Za-z0-9:._-]{1,120}$' OR item ?| ARRAY['staging_id','error']
       OR item->>'kind' IS DISTINCT FROM kind OR item->>'entity_kind' IS DISTINCT FROM category
       OR item->>'verification' IS DISTINCT FROM 'publisher_extract'
       OR item->>'url' IS DISTINCT FROM origin OR (item->>'date')::date IS DISTINCT FROM as_of
       OR EXISTS(SELECT FROM jsonb_each(payload) f WHERE jsonb_typeof(f.value)<>'string'
          OR length(f.value #>> '{}')>512 OR btrim(f.value #>> '{}')<>(f.value #>> '{}'))
    THEN RAISE EXCEPTION 'Invalid source record'; END IF;
    IF src='fl-sunbiz-marion' THEN
      IF payload->>'county_geoid' IS DISTINCT FROM '12083' OR payload->>'principal_state' IS DISTINCT FROM 'FL'
        OR coalesce(payload->>'registration_id','') !~ '^[A-Z0-9]{5,20}$'
        OR k IS DISTINCT FROM 'us-fl:sunbiz:'||(payload->>'registration_id')
        OR coalesce(payload->>'legal_name','')='' OR coalesce(payload->>'principal_city','')=''
        OR coalesce(payload->>'status','')='' OR coalesce(payload->>'principal_address','')=''
        OR payload - ARRAY['county_geoid','principal_state','principal_city','principal_address',
            'legal_name','registration_id','filing_type','filed_on','status'] <> '{}'::jsonb
      THEN RAISE EXCEPTION 'Expected Marion FL principal location and registration'; END IF;
    ELSE
      IF payload->>'county_code' IS DISTINCT FROM '52' OR coalesce(item->>'state','FL')<>'FL'
        OR k !~ '^us-fl:dbpr:[A-Z]{1,8}[0-9]{3,16}$' OR coalesce(payload->>'primary_status','')=''
        OR NOT (payload ? 'secondary_status')
        OR (src='fl-dbpr-marion-food' AND
            (k !~ '^us-fl:dbpr:[A-Z]{2,5}[0-9]{7}$' OR NOT (payload ? 'class') OR
             payload - ARRAY['class','county_code','primary_status','secondary_status'] <> '{}'::jsonb))
        OR (src='fl-dbpr-marion-construction' AND
            (payload->>'board' IS DISTINCT FROM '06' OR coalesce(payload->>'occupation','') !~ '^[A-Z]{1,8}$'
             OR k !~ ('^us-fl:dbpr:'||(payload->>'occupation')||'[0-9]+$')
             OR NOT (payload ?& ARRAY['effective','expires'])
             OR payload - ARRAY['board','occupation','county_code','primary_status','secondary_status',
                  'effective','expires'] <> '{}'::jsonb))
      THEN RAISE EXCEPTION 'Expected Marion FL license record'; END IF;
    END IF;
    SELECT * INTO cur FROM marion_current c
      WHERE c.provider_key=src AND c.entity_key=k AND c.fact_kind=kind FOR UPDATE;
    prior:=cur.observation_id;
    IF prior IS NOT NULL THEN
      IF as_of<cur.source_on OR checked<cur.last_seen THEN
        stale_count:=stale_count+1; CONTINUE;
      END IF;
      SELECT fact INTO STRICT last_fact FROM ingest_observations WHERE observation_id=prior;
      IF payload=last_fact THEN
        -- Only advance freshness. Preserve the original review, evidence and identity.
        UPDATE marion_current SET last_seen=checked,source_on=as_of
          WHERE observation_id=prior AND (last_seen<checked OR source_on<as_of);
        same_count:=same_count+1; CONTINUE;
      END IF;
      IF checked=cur.last_seen AND as_of=cur.source_on THEN
        RAISE EXCEPTION 'Conflicting facts at identical source time';
      END IF;
      diff:=marion_diff(last_fact,payload);
    END IF;
    -- Allocate one receipt only if this batch actually contributes a material event.
    IF aid IS NULL THEN
      digest:=encode(sha256(convert_to(batch::text,'UTF8')),'hex');
      aid:=encode(sha256(convert_to(jsonb_build_array(src,origin,as_of,
            extract(epoch FROM checked),digest)::text,'UTF8')),'hex');
      INSERT INTO ingest_acquisitions(acquisition_id,provider_key,source_url,content_sha256,byte_count,
        archive_key,collected_at,source_date,parser_version,rights_at_collection,policy_version)
      VALUES(aid,src,origin,digest,octet_length(convert_to(batch::text,'UTF8')),digest,checked,as_of,
             'marion-filtered-json:1','internal_only','marion-local-v1');
    END IF;
    INSERT INTO ingest_entities VALUES(k,category) ON CONFLICT DO NOTHING;
    IF NOT EXISTS(SELECT FROM ingest_entities WHERE entity_key=k AND entity_kind=category)
      THEN RAISE EXCEPTION 'Source identity conflict'; END IF;
    -- Include the preceding event so a genuine A -> B -> A reversion is recorded.
    fingerprint_value:=sha256(convert_to(jsonb_build_array(src,k,kind,prior,payload)::text,'UTF8'));
    INSERT INTO ingest_observations(fingerprint,provider_key,entity_key,fact_kind,fact,
                                    evidence_url,observed_on,effective_on,verification)
      VALUES(fingerprint_value,src,k,kind,payload,origin,as_of,NULL,'publisher_extract')
      RETURNING observation_id INTO oid_new;
    INSERT INTO ingest_evidence VALUES(aid,locator,oid_new);
    INSERT INTO ingest_review(observation_id,reason) VALUES(oid_new,reason);
    IF prior IS NULL THEN
      INSERT INTO marion_current VALUES(src,k,kind,oid_new,checked,checked,as_of);
      new_count:=new_count+1;
    ELSE
      INSERT INTO marion_changes VALUES(oid_new,prior,diff);
      UPDATE marion_current SET observation_id=oid_new,last_seen=checked,source_on=as_of
        WHERE observation_id=prior;
      changed_count:=changed_count+1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('new',new_count,'changed',changed_count,'unchanged',same_count,'stale',stale_count);
END $$;
REVOKE ALL ON FUNCTION business_index.marion_apply(text,text,date,timestamptz,jsonb,text)
  FROM PUBLIC,anon,authenticated,service_role;
-- Existing import entry point shares the same lock, validation and change detection.
CREATE OR REPLACE FUNCTION business_index.ingest_append(acq text,rows jsonb) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,business_index AS $$
DECLARE a ingest_acquisitions%ROWTYPE;
BEGIN
  SELECT * INTO STRICT a FROM ingest_acquisitions WHERE acquisition_id=acq
    AND rights_at_collection='internal_only' AND policy_version='marion-local-v1';
  PERFORM marion_apply(a.provider_key,a.source_url,a.source_date,a.collected_at,rows,acq);
END $$;
REVOKE ALL ON FUNCTION business_index.ingest_append(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
