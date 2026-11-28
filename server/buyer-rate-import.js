'use strict';

const { createHash } = require('node:crypto');
const { validateBuyerRateTerms } = require('./buyer-rate-book');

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
  if (!normalized || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(normalized)
    || !Number.isFinite(Date.parse(normalized))) return null;
  return new Date(normalized).toISOString();
}

function prepareBuyerRateImport(input, now = Date.now()) {
  const sourceKind = input?.sourceKind;
  const sourceReference = text(input?.sourceReference);
  const authorizationReference = text(input?.authorizationReference);
  if (!sources.has(sourceKind) || !sourceReference || !authorizationReference) {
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
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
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

module.exports = { prepareBuyerRateImport };
