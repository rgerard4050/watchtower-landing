'use strict';

const { classifyMaterial, getMaterial } = require('./material-catalog');
const normalize = value => typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, ' ') : '';
const counties = new Set(['Marion, FL','Lake, FL','Sumter, FL','Citrus, FL','Alachua, FL']);
const canonicalId = /^place-[a-zA-Z0-9_-]{1,100}$/;
function validIdentity(identity) {
  return !!normalize(identity?.name) && (identity.state == null || normalize(identity.state) === 'fl')
    && (identity.zip == null || /^\d{5}(?:-\d{4})?$/.test(identity.zip))
    && (!!normalize(identity.city) || !!identity.zip);
}
function matchesFacility(identity, link) {
  return validIdentity(identity) && link?.active === true && canonicalId.test(link.yard_id || '')
    && link.state === 'FL' && counties.has(link.region_county) && !!normalize(link.source_group)
    && !!normalize(link.approval_reference) && Array.isArray(link.grade_mappings)
    && (!normalize(identity.city) || normalize(identity.city) === normalize(link.city))
    && (!identity.zip || identity.zip.slice(0,5) === link.zip)
    && [link.display_name, ...(Array.isArray(link.aliases) ? link.aliases : [])].some(name => normalize(name) === normalize(identity.name));
}
function matchFacility(identity, approvedLinks) {
  const matches = (Array.isArray(approvedLinks) ? approvedLinks : []).filter(link => matchesFacility(identity, link));
  return matches.length === 1 ? { facility_status:'verified_facility', yard_id:matches[0].yard_id, facility:matches[0] }
    : { facility_status:'unverified_facility', yard_id:null, facility:null };
}
// Server-controlled lookup only. Existing RPC resolves aliases and rejects ambiguous matches.
async function resolveFacility(identity, rpc) {
  if (!validIdentity(identity)) return matchFacility(identity, []);
  const link = await rpc('ticket_resolve_facility', { p_name:identity.name, p_city:identity.city ?? null, p_state:identity.state ?? null, p_zip:identity.zip ?? null });
  return matchFacility(identity, link ? [link] : []);
}
function resolveGrade(label, facility) {
  const material = classifyMaterial(label);
  const matches = (facility?.grade_mappings || []).filter(mapping => normalize(mapping.raw_label) === normalize(label)
    && typeof mapping.grade_id === 'string' && /^[a-z0-9_.:-]{1,100}$/.test(mapping.grade_id)
    && getMaterial(mapping.material_id) && normalize(mapping.approval_reference));
  if (matches.length !== 1) return { material:material?.id || null, grade:null };
  const match = matches[0];
  if (material && material.id !== match.material_id) return { material:material.id, grade:null };
  return { material:match.material_id, grade:match.grade_id };
}
module.exports = { matchFacility, resolveFacility, resolveGrade, counties, validIdentity };

// Sentinel public catalog's canonical projection: id + slug, name, industry,
// city, county, state_code, postal_code, verification_status, sources, canonical_url.
// Directory publication alone is not proof the business buys a specific grade.
function loadFacilityCrosswalk(exportRecords, {approvals=[],sourceReference}={}) {
  const {createHash}=require('node:crypto');
  const rows=Array.isArray(exportRecords)?exportRecords:exportRecords?.businesses;
  if(!Array.isArray(rows)||rows.length>300000||!Array.isArray(approvals)||typeof sourceReference!=='string'||!sourceReference.trim()||sourceReference.length>500)
    throw new Error('Provide a Sentinel Business Index public export and its source reference.');
  const clean=value=>typeof value==='string'&&value.trim()&&value.length<=500&&!/[\u0000-\u001f\u007f]/.test(value)?value.trim():null;
  const category=/\b(?:scrap(?:\s+metal)?|metal recycl(?:ing|er|ers)|recycl(?:ing|er|ers)|e[- ]?waste|electronics recycl(?:ing|er|ers)|material recovery)\b/i;
  const selected=[],rejected=[],links=[],seen=new Set(),duplicateIds=new Set();
  const matches=new Map();
  for(const row of rows){
    if(!row||typeof row!=='object'||!category.test(String(row.industry||'')+' '+String(row.name||'')))continue;
    const county=typeof row.county==='string'?row.county.replace(/, FL$/i,'').replace(/ County$/i,'')+', FL':null;
    if(row.state_code!=='FL'||!counties.has(county))continue;
    const slug=row.slug;
    const identity={name:clean(row.name),city:clean(row.city),state:'FL',zip:typeof row.postal_code==='string'&&/^\d{5}(?:-\d{4})?$/.test(row.postal_code)?row.postal_code.slice(0,5):null};
    let url;try{url=new URL(row.canonical_url);}catch(_){}
    if(typeof row.id!=='string'||!/^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(row.id)||slug!=='place-'+row.id
      ||!identity.name||!identity.city||!identity.zip||!clean(row.industry)||!Array.isArray(row.sources)||!row.sources.length
      ||!url||url.protocol!=='https:'||url.username||url.password||url.pathname.replace(/\/$/,'')!=='/business-index/profiles/'+slug
      ||!['publisher_listed','verified','independently_verified'].includes(row.verification_status)){
      rejected.push({yard_id:canonicalId.test(slug||'')?slug:null,reason:'INVALID_CANONICAL_RECORD'});continue;
    }
    if(seen.has(slug)){duplicateIds.add(slug);continue;}seen.add(slug);
    matches.set(slug,{yard_id:slug,display_name:identity.name,city:identity.city,state:'FL',zip:identity.zip,region_county:county,industry:row.industry,
      canonical_url:url.href,verification_status:row.verification_status,facility_status:'unverified_facility'});
  }
  for(const key of duplicateIds){matches.delete(key);rejected.push({yard_id:key,reason:'DUPLICATE_CANONICAL_ID'});}
  const approvalMap=new Map();
  for(const a of approvals){if(!a||!matches.has(a.yard_id))throw new Error('Approval refers to an absent or ineligible canonical place.');if(approvalMap.has(a.yard_id))throw new Error('Duplicate facility approval.');approvalMap.set(a.yard_id,a);}
  for(const place of [...matches.values()].sort((a,b)=>a.yard_id.localeCompare(b.yard_id))){
    selected.push(place);
    const a=approvalMap.get(place.yard_id);
    if(!a)continue;
    if(!clean(a.approval_reference)||!clean(a.source_group)||!Array.isArray(a.aliases)||a.aliases.length>30||!a.aliases.every(clean)
      ||!Array.isArray(a.grade_mappings)||a.grade_mappings.length>200||!a.grade_mappings.every(g=>clean(g?.raw_label)&&getMaterial(g.material_id)&&/^[a-z0-9_.:-]{1,100}$/.test(g.grade_id||'')&&clean(g.approval_reference))
      ||new Set(a.grade_mappings.map(g=>normalize(g.raw_label))).size!==a.grade_mappings.length
      ||a.confirmed_name!==place.display_name||a.confirmed_city!==place.city||a.confirmed_zip!==place.zip)
      throw new Error('Facility approval must independently confirm the exported identity and explicit grade mappings.');
    links.push({yard_id:place.yard_id,display_name:place.display_name,aliases:a.aliases.map(clean),city:place.city,state:place.state,zip:place.zip,
      region_county:place.region_county,source_group:clean(a.source_group),approval_reference:clean(a.approval_reference),
      grade_mappings:a.grade_mappings.map(g=>({raw_label:clean(g.raw_label),material_id:g.material_id,grade_id:g.grade_id,approval_reference:clean(g.approval_reference)})),active:true});
  }
  return {source_reference:sourceReference,export_sha256:createHash('sha256').update(JSON.stringify(rows)).digest('hex'),candidates:selected,approved_links:links,rejected};
}
module.exports.loadFacilityCrosswalk=loadFacilityCrosswalk;
