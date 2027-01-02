-- Private Marion counters only. Never count immutable history as active inventory.
SELECT jsonb_build_object(
  'project','mxfpeayghriqoctjzqlz','scope','marion-dbpr-sunbiz',
  'at',statement_timestamp(),
  'source_keys',(SELECT count(*) FROM business_index.marion_current),
  'businesses',(SELECT count(*) FROM business_index.marion_business_search),
  'pending_reviews',(SELECT count(*) FROM business_index.ingest_pending_reviews),
  'material_changes',(SELECT count(*) FROM business_index.marion_changes)
) AS snapshot;
