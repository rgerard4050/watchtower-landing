-- Private staging export for render_founder_site.py --registry.
select jsonb_build_object('project','mxfpeayghriqoctjzqlz','at',statement_timestamp(),
 'totals',(select to_jsonb(t) from (select (select count(*) from business_index.ingest_entities) entities,(select count(*) from business_index.ingest_observations) observations,(select count(*) from business_index.ingest_evidence) evidence,(select count(*) from business_index.ingest_quarantine) quarantine,(select count(*) from business_index.ingest_acquisitions) acquisitions, (select count(*) from business_index.businesses where publication_state='draft') drafts,(select count(*) from business_index.ingest_evidence e left join business_index.ingest_observations o using(observation_id) where o.observation_id is null) orphans,(select count(*) from business_index.registry_payload p join business_index.ingest_acquisitions a using(acquisition_id) where a.content_sha256=encode(sha256(convert_to(p.raw_json,'UTF8')),'hex')) payloads,(select count(*) from business_index.ingest_evidence e join business_index.registry_payload using(acquisition_id)) scheduled_links, (select jsonb_object_agg(provider_key,next_offset) from business_index.registry_cursor) cursors) t),
 'registrations',coalesce((select jsonb_agg(to_jsonb(r) order by filed desc,id) from (
 select distinct on (o.entity_key) o.fact->>'name' as name,o.fact->>'identifier' as id,o.effective_on as filed,o.provider_key as provider,
 o.evidence_url as source, e.record_locator as locator, a.content_sha256 as sha
from business_index.ingest_observations o
join business_index.ingest_evidence e using(observation_id)
join business_index.ingest_acquisitions a using(acquisition_id)
join business_index.registry_cursor c on c.provider_key=o.provider_key
where o.fact_kind='legal_registration' and o.effective_on between current_date-10 and current_date
and o.verification='publisher_extract'
order by o.entity_key, o.observed_on desc, e.acquisition_id, e.record_locator limit 500) r),'[]'::jsonb)) as registry;
