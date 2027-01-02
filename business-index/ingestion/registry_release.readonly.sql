-- Replaces the historical interstate release checker.
SELECT provider_key,count(*) AS current_keys,max(last_seen) AS last_checked
FROM business_index.marion_current GROUP BY provider_key ORDER BY provider_key;
