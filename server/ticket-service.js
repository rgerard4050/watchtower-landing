'use strict';

const { verifyTicket, fingerprintDocument, schema } = require('./ticket-verifier');
const { prepareTicketObservations } = require('./buyer-rate-import');
const { auth, cors, fail, serviceRpc, evidenceBytes } = require('./resident');
const { resolveFacility } = require('./facility-crosswalk');
const { getMaterial } = require('./material-catalog');

const MAX_BATCH = 3; // UI supports 30 documents via one-document requests, bounded server invocation.
const MAX_DOCUMENT_BYTES = 2_750_000;
const MAX_REQUEST_BASE64 = 3_750_000;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const extractionVersion = 'ticket-extraction-v1';
const knownMime = new Set(['image/jpeg', 'image/png', 'application/pdf']);
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function httpError(status, code, message) { return Object.assign(new Error(message), { status, code }); }
function enabled(env = process.env) {
  return env.WATCHTOWER_SCALE_TICKETS_ENABLED === 'true' && env.VERCEL_ENV !== 'production'
    && env.SUPABASE_EXPECTED_PROJECT_REF === require('./pilot-isolation').STAGING_REF;
}

function validateUpload(body) {
  if (body?.consent_to_process !== true || typeof body.publication_consent !== 'boolean') {
    throw httpError(422, 'ticket_consent_required', 'Document processing consent and a separate publication choice are required.');
  }
  if (body.anonymous_stats_consent!==undefined && (typeof body.anonymous_stats_consent!=='boolean'||body.guest!==true))
    throw httpError(422,'ticket_consent_invalid','Anonymous statistics require a guest checkbox choice.');
  if (!Array.isArray(body.documents) || body.documents.length < 1 || body.documents.length > MAX_BATCH) {
    throw httpError(422, 'ticket_batch_size', 'Upload 1 to 3 documents per request; use the scanner for batches of up to 30.');
  }
  if (body.documents.some(doc => !doc || typeof doc.data !== 'string' || !knownMime.has(doc.mime_type))) {
    throw httpError(422, 'ticket_document_type', 'Use JPEG or PNG photos or PDF documents.');
  }
  if (body.documents.reduce((n, doc) => n + doc.data.length, 0) > MAX_REQUEST_BASE64) {
    throw httpError(413, 'ticket_batch_too_large', 'Split this batch into smaller uploads.');
  }
}

function publicCard(record, receipt, comparisons) {
  // This is returned only to the submitting owner (authenticated or signed guest). No public individual-observation endpoint exists.
  return {
    ticket_id: record.ticket_id,
    status: record.status,
    reasons: [...receipt.reasons, ...(record.near_duplicate ? ['NEAR_DUPLICATE_REVIEW'] : [])],
    reward_status: record.reward_status,
    ticket_total: receipt.ticket_total,
    ticket_date: receipt.ticket_date,
    yard_name: receipt.yard_name,
    publication_consent: record.publication_consent === true,
    currency: receipt.currency,
    lines: receipt.lines.map((line, index) => ({
      line_index: line.line_index,
      material_id: line.material_id,
      material_name: getMaterial(line.material_id)?.name || 'Unmapped material',
      grade_id: line.grade_id,
      net_wt: line.net_wt,
      wt_unit: line.wt_unit,
      unit_price: line.unit_price,
      price_unit: line.price_unit,
      line_total: line.line_total,
      expected_line_total:line.expected_line_total,
      realized_unit_price: line.realized_unit_price,
      normalized_quantity: line.normalized_quantity,
      normalized_unit: line.normalized_unit,
      issues: line.issues,
      guidance: line.guidance,
      benchmark: comparisons[index] || { status: 'not_eligible' },
    })),
  };
}

function compare(line, benchmark) {
  if (benchmark?.status !== 'available' || typeof benchmark.median !== 'string'
    || !/^\d+(?:\.\d+)?$/.test(benchmark.median)
    || Number(benchmark.independent_sources) < 3 || Number(benchmark.independent_contributors) < 3
    || line.realized_unit_price === null) return { status: 'building_baseline' };
  const exact = value => { const [whole, fraction = ''] = value.split('.'); return BigInt(whole) * 100000000n + BigInt(fraction.padEnd(8, '0').slice(0, 8)); };
  const difference = exact(line.realized_unit_price) - exact(benchmark.median);
  const differenceText = (n, scale, places) => { const magnitude = n < 0n ? -n : n; return (n < 0n ? '-' : '') + String(magnitude / scale) + '.' + String(magnitude % scale).padStart(places, '0'); };
  const estimatedMedianCents = line.normalized_quantity === null ? null : (exact(benchmark.median) * exact(line.normalized_quantity) * 100n + 5000000000000000n) / 10000000000000000n;
  const actualCents = line.line_total === null ? null : (exact(line.line_total) + 500000n) / 1000000n;
  return { status: 'available', median: benchmark.median, independent_sources: benchmark.independent_sources,
    independent_contributors: benchmark.independent_contributors, observation_count: benchmark.observation_count,
    from: benchmark.from, through: benchmark.through,
    relation: difference === 0n ? 'at_median' : difference < 0n ? 'below_median' : 'above_median',
    realized_minus_median_per_unit: differenceText(difference, 100000000n, 8),
    payout_minus_median_comparison: estimatedMedianCents === null || actualCents === null ? null : differenceText(actualCents-estimatedMedianCents, 100n, 2),
    note: 'Historical same-grade regional comparison, not evidence of misconduct or a guaranteed offer.' };
}

async function ingestOne(doc, userId, publicationConsent, deps, guest=false, anonymous=false) {
  let bytes, fingerprint;
  try {
    bytes = evidenceBytes(doc.data, MAX_DOCUMENT_BYTES);
    fingerprint = fingerprintDocument(bytes, doc.mime_type);
  } catch (_) { throw httpError(422, 'ticket_invalid_document', 'Invalid or oversized ticket document.'); }
  if (await deps.rpc('ticket_document_seen', { p_owner:userId,p_hash: fingerprint.document_hash })) {
    return { status: 'duplicate', reward_status: 'ineligible_duplicate' };
  }
  const extracted = await deps.extract({ bytes, mimeType: doc.mime_type, schema });
  // Validate before sending even partial OCR fields to database functions.
  const { validateSchema } = require('./ticket-verifier');
  if (!validateSchema(extracted?.extraction)) throw httpError(422, 'ticket_invalid_extraction', 'Ticket extraction failed schema validation.');
  const meta = extracted.extraction.ticket_meta;
  const { facility } = await resolveFacility({ name:meta.yard_name_raw, city:meta.yard_city, state:meta.yard_state, zip:meta.yard_zip }, deps.rpc);
  const receipt = verifyTicket(extracted.extraction, { facility });
  let bounds=[];
  if((publicationConsent||anonymous)&&receipt.status==='verified_math_and_yard'){try{bounds=await deps.rpc('ticket_read_price_bounds',{});}catch(_){bounds=[];}}
  const candidates = publicationConsent||anonymous ? prepareTicketObservations(receipt,{bounds}) : [];
  // Original bytes and raw model output are not written to any store or log.
  const record = await deps.rpc('ticket_record_ingestion', {
    p_owner: userId, p_fingerprint: {...fingerprint,guest,anonymous_stats_consent:anonymous}, p_receipt: receipt,
    p_candidates: candidates, p_consent: publicationConsent, p_extraction_version: extractionVersion,
  });
  if (record?.status === 'duplicate') return { status: 'duplicate', reward_status: 'ineligible_duplicate' };
  if (!record?.ticket_id) throw httpError(502, 'ticket_record_unavailable', 'Ticket storage did not confirm a record.');
  const benchmarkRequests=new Map();
  const comparisons = await Promise.all(receipt.lines.map(async line => {
    if (record.status !== 'verified_math_and_yard' || record.reward_status==='backfill_bookkeeping_only' || !line.grade_id || !line.normalized_unit || !receipt.region_county) return { status: 'not_eligible' };
    try {
      const key=JSON.stringify([receipt.region_county,line.material_id,line.grade_id,line.normalized_unit,receipt.ticket_date]);
      if(!benchmarkRequests.has(key))benchmarkRequests.set(key,deps.rpc('ticket_region_benchmark',{p_county:receipt.region_county,p_material:line.material_id,p_grade:line.grade_id,p_unit:line.normalized_unit,p_through:receipt.ticket_date}));
      return compare(line, await benchmarkRequests.get(key));
    } catch (_) { return { status: 'benchmark_unavailable' }; }
  }));
  return publicCard({...record,publication_consent:record.status!=='duplicate_private_copy'&&publicationConsent}, receipt, comparisons);
}

function csvCell(value, numeric = false) {
  let str = value === null || value === undefined ? '' : String(value);
  // Text may contain an attacker-controlled spreadsheet formula. Every field is quoted.
  if (!numeric && /^[\s\uFEFF]*[=+\-@\t\r\n]/.test(str)) str = "'" + str;
  if (numeric && str !== '' && !/^\d+(?:\.\d+)?$/.test(str)) str = '';
  return '"' + str.replace(/"/g, '""') + '"';
}
function buildCsv(tickets) {
  const rows = [['ticket_id', 'date', 'yard', 'material', 'grade', 'net_wt', 'wt_unit', 'unit_price', 'price_unit', 'total', 'ticket_total_once', 'status'].map(value=>csvCell(value)).join(',')];
  for (const ticket of tickets) {
    const r = ticket.receipt;
    if (!r || !Array.isArray(r.lines)) continue;
    for (const [index, line] of r.lines.entries()) {
      rows.push([
        csvCell(ticket.ticket_id), csvCell(r.ticket_date), csvCell(r.yard_name), csvCell(getMaterial(line.material_id)?.name || line.raw_label), csvCell(line.grade_id),
        csvCell(line.net_wt, true), csvCell(line.wt_unit), csvCell(line.unit_price, true), csvCell(line.price_unit),
        csvCell(line.line_total, true), csvCell(index === 0 ? r.ticket_total : null, true), csvCell(ticket.status),
      ].join(','));
    }
  }
  return rows.join('\r\n') + '\r\n';
}

// Printed receipt amounts, not appraised value or tax advice. Use exact fixed-point
// arithmetic and retain a separate held-for-review subtotal, even for backfill.
function summarizeTickets(tickets) {
  const groups=new Map(), months=new Map();
  const zero=()=>({printed:0n,held:0n,missing:0,lines:0});
  const amount=value=>{
    if(typeof value!=='string'||!/^\d{1,16}(?:\.\d{1,8})?$/.test(value))return null;
    const [w,f='']=value.split('.');return BigInt(w)*100000000n+BigInt(f.padEnd(8,'0'));
  };
  const format=n=>String(n/100000000n)+'.'+String(n%100000000n).padStart(8,'0');
  const add=(group,value,held)=>{
    group.lines++;if(value===null){group.missing++;return;}
    group.printed+=value;if(held)group.held+=value;
  };
  let receiptCount=0,heldReceipts=0,receiptTotal=0n,missingReceiptTotal=0;
  for(const ticket of tickets){
    const r=ticket.receipt;
    if(!r||!datePattern.test(r.ticket_date||'')||!Array.isArray(r.lines))continue;
    const month=r.ticket_date.slice(0,7),held=ticket.status!=='verified_math_and_yard';
    receiptCount++;if(held)heldReceipts++;
    const total=amount(r.ticket_total);if(total===null)missingReceiptTotal++;else receiptTotal+=total;
    if(!months.has(month))months.set(month,zero());
    for(const line of r.lines){
      const id=getMaterial(line.material_id)?.id||'unmapped',key=month+'|'+id;
      if(!groups.has(key))groups.set(key,{month,material_id:id,...zero()});
      const value=amount(line.line_total),lineHeld=held||!Array.isArray(line.issues)||line.issues.length>0;
      add(groups.get(key),value,lineHeld);add(months.get(month),value,lineHeld);
    }
  }
  const project=({printed,held,missing,lines,...group})=>({...group,printed_line_total:format(printed),review_line_total:format(held),missing_line_totals:missing,line_count:lines});
  return {currency:'USD',receipt_count:receiptCount,review_receipt_count:heldReceipts,printed_receipt_total:format(receiptTotal),missing_receipt_totals:missingReceiptTotal,
    by_month:[...months].sort(([a],[b])=>a.localeCompare(b)).map(([month,value])=>project({month,...value})),
    by_material_month:[...groups].sort(([a],[b])=>a.localeCompare(b)).map(([,value])=>project({...value,material_name:getMaterial(value.material_id)?.name||'Unmapped material'}))};
}

function validExport(body) {
  if (Array.isArray(body.ticket_ids) && body.ticket_ids.length >= 1 && body.ticket_ids.length <= 30
    && body.ticket_ids.every(id=>typeof id==='string' && uuid.test(id))) {
    return { p_ids: [...new Set(body.ticket_ids)], p_from: null, p_to: null };
  }
  if (typeof body.from === 'string' && typeof body.to === 'string' && datePattern.test(body.from) && datePattern.test(body.to)) {
    const from = Date.parse(body.from + 'T00:00:00Z'), to = Date.parse(body.to + 'T00:00:00Z');
    if (Number.isFinite(from) && Number.isFinite(to) && new Date(from).toISOString().slice(0,10)===body.from
      && new Date(to).toISOString().slice(0,10)===body.to && to>=from && to-from<=366*86400000) return { p_ids: null, p_from: body.from, p_to: body.to };
  }
  throw httpError(422, 'ticket_export_range', 'Select up to 30 ticket IDs or a valid date range of at most 367 days.');
}

function createTicketHandler(deps = {}) {
  const services = { auth, rpc: serviceRpc, enabled, extract: input=>require('./ticket-ocr-adapter').extractTicket(input), guestAccess:require('./ticket-guest-session').createGuestAccess({rpc:deps.rpc||serviceRpc}), ...deps };
  return async function handleTickets(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (cors(req, res, 'POST,OPTIONS')) return;
    if (req.method !== 'POST') return fail(res, 405, 'method_not_allowed', 'Use POST.');
    if (!services.enabled()) return fail(res, 403, 'ticket_ingestion_disabled', 'Ticket ingestion is disabled.');
    try {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(422, 'ticket_invalid_request', 'A JSON request is required.');
      const guest = body.guest === true;
      let owner,ip;
      if (guest) {
        const access = await services.guestAccess(req,res,body);
        if (access.response) return res.status(200).json(access.response);
        owner=access.owner;ip=access.ip;
      } else {
        const { user } = await services.auth(req);
        if (!user?.id || user.is_anonymous || !uuid.test(user.id)) return fail(res, 401, 'unauthorized', 'Resident sign-in is required.');
        owner=user.id;
      }
      if (!uuid.test(owner||'')) throw httpError(401,'unauthorized','Ticket session is unavailable.');
      if(body.action==='guest_claim'){
        if(guest||body.confirm!==true)throw httpError(422,'ticket_claim_invalid','Confirm transfer while signed in.');
        const {owner:source}=await services.guestAccess(req,res,body);
        const result=await services.rpc('ticket_claim_guest',{p_guest:source,p_user:owner});
        if(!Number.isInteger(result)||result<0)throw httpError(409,'ticket_claim_failed','Guest session expired or already claimed.');
        require('./ticket-guest-session').clearGuest(res);
        return res.status(200).json({claimed:result});
      }
      if (body.action === 'review') {
        if (!uuid.test(body.ticket_id||'') || body.acknowledge !== true) throw httpError(422,'ticket_review_invalid','Choose a ticket and acknowledge its review flag.');
        const result=await services.rpc('ticket_acknowledge_review',{p_owner:owner,p_ticket:body.ticket_id});
        return res.status(200).json(result);
      }
      if (body.action === 'export' || body.action === 'bookkeeping') {
        const args = validExport(body);
        const tickets = await services.rpc('ticket_export_owner', { p_owner: owner, ...args });
        if (!Array.isArray(tickets)) throw httpError(502, 'ticket_export_unavailable', 'Ticket export unavailable.');
        if(body.action==='bookkeeping') return res.status(200).json(summarizeTickets(tickets));
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="watchtower-ticket-bookkeeping.csv"');
        return res.status(200).end(buildCsv(tickets));
      }
      if (body.action !== 'upload') throw httpError(422, 'ticket_invalid_action', 'Select upload or export.');
      validateUpload(body);
      if (await services.rpc(guest?'ticket_guest_upload':'ticket_reserve_upload',guest?
        {p_owner:owner,p_count:body.documents.length,p_ip:ip}:{p_owner:owner,p_count:body.documents.length,p_guest:false})!==true) throw httpError(429,'ticket_upload_limit','Daily scan limit reached. Export your completed receipts and try again another day.');
      // A bounded batch can be split across requests without losing ownership or deduplication guarantees.
      const results = [];
      const started=Date.now();
      for (const [index, doc] of body.documents.entries()) {
        if(index>0&&Date.now()-started>20_000){results.push({index,status:'failed',code:'ticket_request_budget',message:'Request time budget reached. Upload this receipt separately.'});continue;}
        try { results.push({ index, ...await ingestOne(doc, owner, guest?false:body.publication_consent, services, guest, guest&&body.anonymous_stats_consent===true) }); }
        catch (error) {
          const code=error.status && error.code ? error.code : 'ticket_ingestion_failed';
          const approvedMessages=new Set(['ticket_unreadable','ticket_not_receipt','ticket_multiple_documents','ticket_ocr_schema','ticket_invalid_document','ticket_provider_not_approved','ticket_provider_not_configured','ticket_ocr_unavailable']);
          results.push({ index, status:'failed',code,message:approvedMessages.has(code)?error.message:'Ticket processing failed. Try again or retake the photo.' });
        }
      }
      return res.status(200).json({ results, dry_run_rewards_only: true });
    } catch (error) {
      return fail(res, error.status || 500, error.code || 'ticket_failure', error.status && error.status < 500 ? error.message : 'Ticket operation unavailable.');
    }
  };
}
module.exports = { createTicketHandler, handleTickets: createTicketHandler(), buildCsv, summarizeTickets, compare, enabled };
