BEGIN;

CREATE TABLE business_index.directory_releases (
  release_id text PRIMARY KEY CHECK (release_id ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  active boolean NOT NULL DEFAULT false CHECK (NOT active OR published_at IS NOT NULL)
);
CREATE UNIQUE INDEX directory_one_active ON business_index.directory_releases (active) WHERE active;

CREATE TABLE business_index.directory_release_profiles (
  release_id text NOT NULL REFERENCES business_index.directory_releases,
  business_id uuid NOT NULL,
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  PRIMARY KEY (release_id, business_id),
  CHECK (document ->> 'id' = business_id::text),
  CHECK (document - ARRAY['id','slug','name','industry','city','region','county','county_geoid','state_code',
    'address','postal_code','website','phone','latitude','longitude','verification_status','last_observed_at',
    'verified_at','canonical_url','sources'] = '{}'::jsonb),
  CHECK (document ?& ARRAY['id','name','canonical_url','last_observed_at','verification_status','sources'])
);

REVOKE ALL ON business_index.directory_releases, business_index.directory_release_profiles FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON business_index.directory_releases, business_index.directory_release_profiles TO service_role;

CREATE FUNCTION public.wt_bi_directory_read(operation text, parameters jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, business_index
AS $$
DECLARE
  release business_index.directory_releases%ROWTYPE;
  id uuid := (parameters ->> 'id')::uuid;
  p integer := greatest(1,least(1000,coalesce((parameters ->> 'page')::integer,1)));
  lim integer := greatest(1,least(100,coalesce((parameters ->> 'limit')::integer,25)));
  result jsonb;
BEGIN
  SELECT * INTO release FROM business_index.directory_releases WHERE active;
  IF NOT FOUND THEN RETURN jsonb_build_object('unavailable',true); END IF;
  IF operation IN ('business','history') THEN
    SELECT document INTO result FROM business_index.directory_release_profiles
    WHERE release_id=release.release_id AND business_id=id;
    IF result IS NULL OR operation='business' THEN RETURN result; END IF;
    WITH records AS (
      SELECT DISTINCT ON (entry.document ->> 'last_observed_at') entry.document, entry.document ->> 'last_observed_at' observed
      FROM business_index.directory_release_profiles entry JOIN business_index.directory_releases historic USING(release_id)
      WHERE entry.business_id=id AND historic.published_at IS NOT NULL
      ORDER BY entry.document ->> 'last_observed_at' DESC, historic.published_at DESC
    ), selected AS (SELECT * FROM records ORDER BY observed DESC LIMIT lim OFFSET (p-1)*lim)
    SELECT jsonb_build_object('items',coalesce(jsonb_agg(document ORDER BY observed DESC),'[]'),
      'page',p,'limit',lim,'total',(SELECT count(*) FROM records)) INTO result FROM selected;
    RETURN result;
  END IF;
  IF operation='coverage' THEN
    RETURN (SELECT jsonb_build_object('profiles',count(*),'states',count(DISTINCT document ->> 'state_code'),
      'published_at',release.published_at,'release_id',release.release_id,'last_observed_at',max(document ->> 'last_observed_at'),
      'commercial_activity_profiles',0) FROM business_index.directory_release_profiles WHERE release_id=release.release_id);
  END IF;
  IF operation='commercial_activity' THEN
    RETURN jsonb_build_object('items','[]'::jsonb,'page',p,'limit',lim,'total',0,'status','no_approved_records');
  END IF;
  IF operation NOT IN ('search','locations','industries') THEN RETURN NULL; END IF;
  WITH filtered AS (
    SELECT document FROM business_index.directory_release_profiles
    WHERE release_id=release.release_id
      AND (NOT (parameters ? 'state') OR document ->> 'state_code'=parameters ->> 'state')
      AND (NOT (parameters ? 'county') OR document ->> 'county_geoid'=parameters ->> 'county')
      AND (NOT (parameters ? 'city') OR lower(document ->> 'city')=lower(parameters ->> 'city'))
      AND (NOT (parameters ? 'industry') OR lower(document ->> 'industry')=lower(parameters ->> 'industry'))
      AND (NOT (parameters ? 'q') OR NOT EXISTS (
        SELECT 1 FROM regexp_split_to_table(lower(parameters ->> 'q'),'[^[:alnum:]]+') token
        WHERE token <> '' AND strpos(lower(concat_ws(' ',document ->> 'name',document ->> 'city',document ->> 'industry',document ->> 'address')),token)=0
      ))
      AND (NOT (parameters ? 'km') OR
        6371 * acos(least(1.,greatest(-1.,sin(radians((parameters ->> 'lat')::float8))*sin(radians((document ->> 'latitude')::float8)) +
          cos(radians((parameters ->> 'lat')::float8))*cos(radians((document ->> 'latitude')::float8))*
          cos(radians((document ->> 'longitude')::float8-(parameters ->> 'lon')::float8))))) <= (parameters ->> 'km')::float8)
  ), records AS (
    SELECT document AS item, lower(document ->> 'name') AS label, document ->> 'id' AS key
    FROM filtered WHERE operation='search'
    UNION ALL
    SELECT jsonb_build_object('industry',document ->> 'industry','profiles',count(*)),lower(document ->> 'industry'),''
    FROM filtered WHERE operation='industries' GROUP BY document ->> 'industry'
    UNION ALL
    SELECT jsonb_build_object('state',document ->> 'state_code','region',document ->> 'region',
      'county',document ->> 'county','county_geoid',document ->> 'county_geoid','city',document ->> 'city','profiles',count(*)),
      lower(document ->> 'city'),document ->> 'county_geoid'
    FROM filtered WHERE operation='locations' GROUP BY document ->> 'state_code',document ->> 'region',
      document ->> 'county',document ->> 'county_geoid',document ->> 'city'
  ), selected AS (SELECT * FROM records ORDER BY label,key LIMIT lim OFFSET (p-1)*lim)
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(item ORDER BY label,key),'[]'),
    'page',p,'limit',lim,'total',(SELECT count(*) FROM records)) INTO result FROM selected;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.wt_bi_directory_read(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.wt_bi_directory_read(text,jsonb) TO service_role;

CREATE TABLE business_index.directory_feedback (
  request_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  profile_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('claim','correct')),
  email text NOT NULL CHECK (length(email) BETWEEN 5 AND 254),
  detail text NOT NULL CHECK (length(detail) <= 1000),
  status text NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review','resolved','dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (profile_id,kind,email,detail)
);
CREATE INDEX directory_feedback_rate ON business_index.directory_feedback (created_at,email);

REVOKE ALL ON business_index.directory_feedback FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT, INSERT ON business_index.directory_feedback TO service_role;
CREATE FUNCTION public.wt_bi_directory_feedback(profile_id uuid, kind text, email text, detail text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog,business_index AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM directory_release_profiles p JOIN directory_releases r USING (release_id)
                  WHERE r.active AND p.business_id=$1) THEN RETURN 'not_found'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('business_index.directory_feedback'));
  IF (SELECT count(*) FROM directory_feedback f WHERE f.created_at >= now()-interval '1 minute') >= 60
      OR (SELECT count(*) FROM directory_feedback f WHERE f.email=lower($3) AND f.created_at >= now()-interval '1 hour') >= 5
    THEN RETURN 'busy'; END IF;
  INSERT INTO directory_feedback(profile_id,kind,email,detail) VALUES ($1,$2,lower($3),$4) ON CONFLICT DO NOTHING;
  RETURN 'pending_review';
END;
$$;
REVOKE ALL ON FUNCTION public.wt_bi_directory_feedback(uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.wt_bi_directory_feedback(uuid,text,text,text) TO service_role;

COMMIT;
