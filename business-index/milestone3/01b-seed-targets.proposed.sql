-- PROPOSAL ONLY. Seed independently reviewed website domains in staging.
begin;
create temp table wt_website_review on commit drop as
select * from jsonb_to_recordset('[{"slug": "idr-hvac-solutions-ocala", "registration_id": "L22000303718", "website": "https://www.idrhvac.com/", "website_evidence": "https://www.idrhvac.com/", "registry_evidence": "https://search.sunbiz.org/Inquiry/corporationsearch/SearchResultDetail?aggregateId=flal-l22000303718-b3737465-a762-48a1-9a7d-97a0d49af607&directionType=ForwardList&inquirytype=EntityName&listNameOrder=IDRFUNDING+L230004789540&searchNameOrder=IDRHVACSOLUTIONS+L220003037180&searchTerm=IDREENA+LLC", "basis": "Business name and street location match the Florida registration and the business website.", "reviewed_on": "2026-12-03"}, {"slug": "pals-ocala-auto-repair", "registration_id": "L24000501243", "website": "https://www.palsocalaautorepair.com/", "website_evidence": "https://www.palsocalaautorepair.com/contactus", "registry_evidence": "https://search.sunbiz.org/Inquiry/CorporationSearch/SearchResultDetail?aggregateId=flal-l24000501243-9330945d-f6eb-4d68-9d23-2ce97d1b9a38&directionType=ForwardList&inquirytype=EntityName&listNameOrder=PALSADEVELOPMENT+P090000222540&searchNameOrder=PALSAUTOREPAIR+L240005012430&searchTerm=PALRE+LLC", "basis": "Business name and street location match the Florida registration and the business website.", "reviewed_on": "2026-12-03"}, {"slug": "ocala-heating-and-air-conditioning", "registration_id": "L17000079478", "website": "https://ocalaheatingandair.com/", "website_evidence": "https://ocalaheatingandair.com/commercial-service-repair-and-installation/", "registry_evidence": "https://search.sunbiz.org/Inquiry/corporationsearch/SearchResultDetail?aggregateId=flal-l17000079478-2f0ab3bb-1da7-497f-af53-621755843449&directionType=ForwardList&inquirytype=EntityName&listNameOrder=OCALAHEATINGAIRCONDITIONING+L170000794780&searchNameOrder=OCALAHEATINGAIRCONDITIONING+L170000794780&searchTerm=OCALA+HEALTHCARE+HOLDINGS+LLC", "basis": "Business name and street location match the Florida registration and the business website.", "reviewed_on": "2026-12-03"}, {"slug": "fl-l14000037280", "registration_id": "L14000037280", "website": "https://www.cfeocala.com/", "website_evidence": "https://www.cfeocala.com/", "registry_evidence": "https://search.sunbiz.org/Inquiry/corporationsearch/SearchResultDetail?aggregateId=flal-l14000037280-c4c0ced6-5f1a-4ae3-8948-fea1e412770c&directionType=Initial&inquirytype=EntityName&listNameOrder=CENTRALFLORIDAELECTRIC+3853632&searchNameOrder=CENTRALFLORIDAELECTRICOCALA+L140000372800&searchTerm=CENTRAL+FLORIDA+ELECTRIC%2C+INC.", "basis": "Business name and street location match the Florida registration and the business website.", "reviewed_on": "2026-12-03"}, {"slug": "fl-p99000022119", "registration_id": "P99000022119", "website": "https://www.ocalalandscape.com/", "website_evidence": "https://www.ocalalandscape.com/contact", "registry_evidence": "https://search.sunbiz.org/Inquiry/corporationsearch/SearchResultDetail?aggregateId=domp-p99000022119-a96016db-a352-410b-a2a6-8e0c9a2a46fe&directionType=ForwardList&inquirytype=EntityName&listNameOrder=OCALALANDLEASING+M656810&searchNameOrder=OCALALANDSCAPEMANAGEMENT+P990000221190&searchTerm=OCALA+LAND+", "basis": "Business name and street location match the Florida registration and the business website.", "reviewed_on": "2026-12-03"}, {"slug": "fl-p96000043146", "registration_id": "P96000043146", "website": "https://www.stevensroofinginc.com/", "website_evidence": "https://www.stevensroofinginc.com/contact-us", "registry_evidence": "https://search.sunbiz.org/Inquiry/corporationsearch/SearchResultDetail?aggregateId=domp-p96000043146-9a868a65-ee8e-462a-9d1f-ceb55b8e736c&directionType=ForwardList&inquirytype=EntityName&listNameOrder=STEVENSROBINSON+F678150&searchNameOrder=STEVENSROOFING+P960000431460&searchTerm=STEVENSON+LAW+FIRM%2C+P.L.L.C.", "basis": "Business name and street location match the Florida registration and the business website.", "reviewed_on": "2026-12-03"}]'::jsonb) as r(
 slug text, registration_id text, website text, website_evidence text,
 registry_evidence text, basis text, reviewed_on date
);
create temp table wt_website_seed on commit drop as
select b.id, review.*
from wt_website_review review
join business_index.businesses b on b.slug=review.slug and b.publication_state='draft'
where exists (
  select 1 from business_index.observations o join business_index.sources s on s.id=o.source_id
  where o.business_id=b.id and s.business_id=b.id and o.field='fl_registration'
    and o.evidence_status='verified' and o.value->>'registration_id'=review.registration_id
    and s.url=review.registry_evidence
);
do $$ begin
  if (select count(*) from wt_website_seed)<>6 then raise exception 'Unexpected approved target count'; end if;
end $$;
insert into business_index.sources(business_id,url,source_type,reuse_status,retrieved_at)
select id,website_evidence,'business_published_website','review_required',reviewed_on::timestamptz
from wt_website_seed on conflict(business_id,url) do nothing;
insert into business_index.website_targets(business_id,url,association_source_id)
select seed.id,seed.website,s.id from wt_website_seed seed
join business_index.sources s on s.business_id=seed.id and s.url=seed.website_evidence
on conflict (business_id) do nothing;
commit;
