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
