'use strict';

const { createHash } = require('node:crypto');
const { parseQuoteTimestamp, validateBuyerRateTerms } = require('./buyer-rate-book');

const columns = [
  'rateId', 'buyerId', 'buyerName', 'facility', 'materialId', 'tradeGrade', 'evidenceReference',
  'currency', 'unit', 'pricePerLb', 'minWeightLb', 'maxWeightLb', 'effectiveAt', 'expiresAt',
];
const numberFields = new Set(['pricePerLb', 'minWeightLb', 'maxWeightLb']);
const sources = new Set(['manual_quote', 'spreadsheet', 'scheduled_report']);
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Excel-compatible CSV with comma delimiters, quoted cells, and CRLF or LF rows.
function parseCsv(csv) {
  const records = [];
  const input = csv.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trimEnd();
  const cellPattern = /(?:"((?:[^"]|"")*)"|([^",\n\r]*))([,\n]|$)/gy;
  let record = [];
  while (cellPattern.lastIndex < input.length) {
    const cell = cellPattern.exec(input);
    if (!cell) return null;
    record.push(cell[1] === undefined ? cell[2] : cell[1].replace(/""/g, '"'));
    if (cell[3] === ',' && cellPattern.lastIndex === input.length) return null;
    if (cell[3] !== ',') {
      records.push(record);
      record = [];
    }
  }
  const header = records.shift();
  if (header?.length !== columns.length || new Set(header).size !== columns.length
    || header.some((name) => !columns.includes(name))) return null;
  if (records.some((row) => row.length !== header.length)) return null;
  return records.map((row) => Object.fromEntries(header.map((name, index) => [name, row[index]])));
}

function text(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 500 && !/[\u0000-\u001f\u007f]/.test(trimmed) ? trimmed : null;
}

function normalizeValue(name, value) {
  if (numberFields.has(name)) {
    if (typeof value === 'number') return Number.isFinite(value) && value <= Number.MAX_SAFE_INTEGER ? value : null;
    if (typeof value !== 'string' || !/^\d{1,12}(?:\.\d{1,8})?$/.test(value.trim())) return null;
    return Number(value);
  }
  const normalized = text(value);
  if (name !== 'effectiveAt' && name !== 'expiresAt') return normalized;
  const instant = parseQuoteTimestamp(normalized);
  return Number.isFinite(instant) ? new Date(instant).toISOString() : null;
}

function prepareBuyerRateImport(input, now = Date.now()) {
  const sourceKind = input?.sourceKind;
  const sourceReference = text(input?.sourceReference);
  const authorizationReference = text(input?.authorizationReference);
  if (Object.hasOwn(input || {}, 'source_type') || !sources.has(sourceKind) || !sourceReference || !authorizationReference) {
    return { error: 'Select an intake channel and include references to the supplier document and authorization.' };
  }
  let rows = input.rows;
  if (input.csv !== undefined) {
    if (rows !== undefined || sourceKind === 'manual_quote' || typeof input.csv !== 'string' || input.csv.length > 200_000) {
      return { error: 'Provide one normalized row set or a CSV export of up to 200 KB.' };
    }
    rows = parseCsv(input.csv);
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > 200 || (sourceKind === 'manual_quote' && rows.length !== 1)) {
    return { error: 'Provide one manual quote or 1 to 200 rows with all required columns.' };
  }

  const errors = [];
  const candidates = [];
  const rateKeys = new Set();
  for (const [index, row] of rows.entries()) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || Object.hasOwn(row,'source_type')) {
      errors.push({ row: index + 1, reason: 'INVALID_ROW' });
      continue;
    }
    const fields = Object.fromEntries(columns.map((name) => [name, normalizeValue(name, row[name])]));
    const review = Object.values(fields).includes(null) ? { reason: 'INCOMPLETE_RATE' } : validateBuyerRateTerms(fields, now);
    const rateKey = digest([fields.buyerId, fields.facility, fields.rateId]);
    if (!review.valid || rateKeys.has(rateKey)) {
      errors.push({ row: index + 1, reason: review.valid ? 'DUPLICATE_RATE' : review.reason });
      continue;
    }
    rateKeys.add(rateKey);
    candidates.push({ ...fields, sourceType: 'import_candidate', verified: false, active: false });
  }
  if (errors.length) return { errors };
  const fingerprint = digest([sourceKind, sourceReference, authorizationReference, candidates.map(digest).sort()]);
  return { fingerprint, sourceKind, sourceReference, authorizationReference, candidates };
}

// Historical evidence is intentionally NOT a buyer rate: no verified/active/rateId,
// validity window or purchasing authorization is emitted. Existing quote intake is unchanged.
function prepareTicketObservations(receipt, {bounds=[],now=Date.now()}={}) {
  const when=Date.parse((receipt?.ticket_date||'')+'T00:00:00Z');
  const today=Math.floor(now/86400000)*86400000;
  if (receipt?.status !== 'verified_math_and_yard' || !receipt.yard_id || !receipt.region_county || !receipt.source_group
    || !Number.isFinite(when)||when<today-90*86400000||when>today||!Array.isArray(bounds)) return [];
  const scaled=value=>{
    if(typeof value!=='string'||!/^\d{1,16}(?:\.\d{1,8})?$/.test(value))return null;
    const [w,f='']=value.split('.');return BigInt(w)*100000000n+BigInt(f.padEnd(8,'0'));
  };
  return receipt.lines.filter(line => {
    if(!line.grade_id||!line.material_id||line.issues.length||!['lb','ea'].includes(line.normalized_unit))return false;
    const price=scaled(line.realized_unit_price);
    const matching=bounds.filter(b=>b.material_id===line.material_id&&b.unit===line.normalized_unit&&typeof b.approval_reference==='string'&&b.approval_reference.trim());
    if(price===null||price<=0n||matching.length!==1)return false;
    const lo=scaled(matching[0].min_price),hi=scaled(matching[0].max_price);
    return lo!==null&&hi!==null&&lo>0n&&hi>=lo&&price>=lo&&price<=hi;
  }).map(line => ({
      source_type: 'user_scale_ticket',line_index:line.line_index,material_id:line.material_id,grade_id:line.grade_id,
      quantity:line.normalized_quantity,unit:line.normalized_unit,realized_unit_price:line.realized_unit_price,
      verification_tier:'verified_math_and_yard',
  }));
}

// Single canonical import boundary. Distinct evidence lanes use the existing private
// import ledger; no evidence adapter emits a live rate or a realized settlement.
async function prepareCommodityEvidenceImport(input, { rpc, now = Date.now() } = {}) {
  const { kinds, safeText, exactKeys, adaptEvidenceRow } = require('./commodity-evidence-adapters');
  if (!exactKeys(input,['source_type','source_reference','authorization_reference','rows'])
    || !kinds.has(input.source_type) || !safeText(input.source_reference) || !safeText(input.authorization_reference)
    || !Array.isArray(input.rows) || input.rows.length < 1 || input.rows.length > 200
    || !Number.isFinite(now) || (input.source_type === 'voluntary_buyer_quote' && typeof rpc !== 'function')) {
    return { error:'Provide one evidence source type, source and authorization references, and 1–200 normalized rows.' };
  }
  const candidates = [], errors = [], keys = new Set();
  for (const [index,row] of input.rows.entries()) {
    const candidate = await adaptEvidenceRow(input.source_type,row,{rpc,now,prepareBuyerRateImport});
    if (!candidate) { errors.push({row:index+1,reason:'INVALID_EVIDENCE_ROW'}); continue; }
    const key = digest(candidate.source_type === 'county_contract_formula'
      ? [candidate.contract_id,candidate.document_locator,candidate.transport_arrangement]
      : candidate.source_type === 'closed_surplus_auction' ? [candidate.platform,candidate.lot_id]
        : [candidate.facility_identity,candidate.quote_id,candidate.raw_label]);
    if (keys.has(key)) { errors.push({row:index+1,reason:'DUPLICATE_EVIDENCE'}); continue; }
    keys.add(key); candidates.push(candidate);
  }
  if (errors.length) return {errors};
  candidates.sort((a,b)=>digest(a).localeCompare(digest(b)));
  const sourceKind = input.source_type, sourceReference = safeText(input.source_reference), authorizationReference = safeText(input.authorization_reference);
  return {sourceKind,sourceReference,authorizationReference,candidates,
    fingerprint:digest([sourceKind,sourceReference,authorizationReference,candidates.map(digest)])};
}
module.exports = { prepareBuyerRateImport, prepareTicketObservations, prepareCommodityEvidenceImport };
