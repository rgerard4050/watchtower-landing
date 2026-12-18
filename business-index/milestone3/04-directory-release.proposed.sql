BEGIN;

CREATE SCHEMA IF NOT EXISTS business_index;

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

ALTER TABLE business_index.directory_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_index.directory_release_profiles ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA business_index TO service_role;
REVOKE ALL ON business_index.directory_releases, business_index.directory_release_profiles FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON business_index.directory_releases, business_index.directory_release_profiles TO service_role;

CREATE FUNCTION public.wt_bi_directory_read(operation text, parameters jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, business_index
AS $$
DECLARE
  release business_index.directory_releases%ROWTYPE;
  id uuid;
  slug_arg text := nullif(parameters ->> 'slug', '');
  p integer := CASE WHEN (parameters ->> 'page') ~ '^[0-9]{1,9}$'
    THEN greatest(1,least(1000,(parameters ->> 'page')::integer)) ELSE 1 END;
  lim integer := CASE WHEN (parameters ->> 'limit') ~ '^[0-9]{1,9}$'
    THEN greatest(1,least(100,(parameters ->> 'limit')::integer)) ELSE 25 END;
  result jsonb;
BEGIN
  SELECT * INTO release FROM business_index.directory_releases WHERE active;
  IF NOT FOUND THEN RETURN jsonb_build_object('unavailable',true); END IF;
  IF operation IN ('business','history') THEN
    IF parameters ? 'id' AND (parameters ->> 'id') ~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' THEN
      id := (parameters ->> 'id')::uuid;
      IF slug_arg IS NOT NULL AND slug_arg LIKE 'place-%' AND substring(slug_arg FROM 7) <> id::text THEN
        RETURN NULL;
      END IF;
      SELECT entry.document INTO result
      FROM business_index.directory_release_profiles entry
      WHERE entry.release_id = release.release_id
        AND entry.business_id = id
        AND (slug_arg IS NULL OR entry.document ->> 'slug' = slug_arg);
    ELSIF slug_arg IS NOT NULL THEN
      IF slug_arg LIKE 'place-%' AND NOT (substring(slug_arg FROM 7) ~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$') THEN
        RETURN NULL;
      END IF;
      SELECT entry.business_id, entry.document INTO id, result
      FROM business_index.directory_release_profiles entry
      WHERE entry.release_id = release.release_id
        AND entry.document ->> 'slug' = slug_arg
        AND (NOT (slug_arg LIKE 'place-%') OR entry.business_id::text = substring(slug_arg FROM 7));
    ELSE
      RETURN NULL;
    END IF;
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
      AND (NOT (parameters ? 'km') OR CASE
        WHEN NOT (parameters ?& ARRAY['lat','lon','km'])
          OR NOT (parameters ->> 'lat' ~ '^-?[0-9]{1,3}([.][0-9]{1,20})?$')
          OR NOT (parameters ->> 'lon' ~ '^-?[0-9]{1,3}([.][0-9]{1,20})?$')
          OR NOT (parameters ->> 'km' ~ '^[0-9]{1,7}([.][0-9]{1,20})?$')
          OR NOT (document ->> 'latitude' ~ '^-?[0-9]{1,3}([.][0-9]{1,20})?$')
          OR NOT (document ->> 'longitude' ~ '^-?[0-9]{1,3}([.][0-9]{1,20})?$')
        THEN false
        WHEN abs((parameters ->> 'lat')::float8) > 90
          OR abs((parameters ->> 'lon')::float8) > 180
          OR abs((document ->> 'latitude')::float8) > 90
          OR abs((document ->> 'longitude')::float8) > 180
        THEN false
        ELSE 6371 * acos(least(1.,greatest(-1.,
          sin(radians((parameters ->> 'lat')::float8))*sin(radians((document ->> 'latitude')::float8)) +
          cos(radians((parameters ->> 'lat')::float8))*cos(radians((document ->> 'latitude')::float8))*
          cos(radians((document ->> 'longitude')::float8-(parameters ->> 'lon')::float8))
        ))) <= (parameters ->> 'km')::float8
      END)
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

COMMIT;
