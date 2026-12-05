-- Read-only linkage inventory. Deliberately excludes address, phone and account data.
SELECT b.id, b.slug, b.display_name, b.website, b.city, b.state,
       ARRAY(
         SELECT DISTINCT upper(o.value->>'registration_id')
         FROM business_index.observations o
         JOIN business_index.sources s ON s.id=o.source_id AND s.business_id=b.id
         WHERE o.business_id=b.id AND o.field='fl_registration'
           AND s.source_type='florida_division_of_corporations'
       ) AS registration_ids
FROM business_index.businesses b
ORDER BY b.id;
