-- Private, owner-only. NULL means no supported address, service area, license or review date.
-- Status codes belong to the publisher. Last checked is not owner verification.
SELECT business_key, name, address, license_status, service_area,
       source_attribution, last_checked, last_verified
FROM business_index.marion_business_search
ORDER BY name,business_key;
