'use strict';

const { createHash } = require('node:crypto');
const schema = require('./ticket-extraction.schema.json');
const { classifyMaterial, getMaterial, CATALOG_VERSION } = require('./material-catalog');
const { resolveGrade, matchFacility } = require('./facility-crosswalk');
const { assessResidentHandling } = require('./material-policy');

const SCALE = 100000000n;
const CONFIDENCE = 0.85;
const sha = value => createHash('sha256').update(value).digest('hex');
const normalize = value => typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, ' ') : '';
const decimalPattern = /^\d{1,12}(?:\.\d{1,8})?$/;
const weightRatios = { lb: [1n, 1n], kg: [100000000n, 45359237n], short_ton: [2000n, 1n], long_ton: [2240n, 1n], metric_ton: [100000000000n, 45359237n] };

function validateSchema(value, rule = schema) {
  if (rule.$ref) return validateSchema(value, schema.$defs[rule.$ref.split('/').pop()]);
  if (rule.enum) return rule.enum.includes(value);
  const types = Array.isArray(rule.type) ? rule.type : [rule.type];
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (!types.includes(type) && !(types.includes('integer') && Number.isInteger(value))) return false;
  if (value === null) return true;
  if (type === 'string') return (rule.maxLength === undefined || value.length <= rule.maxLength)
    && !/[\u0000-\u001f\u007f]/.test(value) && (!rule.pattern || new RegExp(rule.pattern).test(value));
  if (type === 'number') return Number.isFinite(value)
    && (rule.minimum === undefined || value >= rule.minimum)
    && (rule.maximum === undefined || value <= rule.maximum);
  if (type === 'array') return value.length >= (rule.minItems || 0)
    && value.length <= (rule.maxItems ?? Infinity) && value.every(item => validateSchema(item, rule.items));
  if (type === 'object') return (rule.required || []).every(key => Object.hasOwn(value, key))
    && Object.keys(value).every(key => Object.hasOwn(rule.properties, key) && validateSchema(value[key], rule.properties[key]));
  return false;
}

function scaled(value) {
  if (typeof value !== 'string' || !decimalPattern.test(value)) return null;
  const [whole, frac = ''] = value.split('.');
  return BigInt(whole) * SCALE + BigInt(frac.padEnd(8, '0'));
}
function abs(a) { return a < 0n ? -a : a; }
function roundDiv(n, d) {
  if (d <= 0n || n < 0n) return null;
  return (n + d / 2n) / d;
}
function format(n) {
  if (n === null) return null;
  return String(n / SCALE) + '.' + String(n % SCALE).padStart(8, '0').replace(/0+$/, '').padEnd(2, '0');
}
function canonical(n) { return n === null ? null : format(n); }
function convert(value, from, to) {
  if (value === null || !from || !to || from === 'ton' || to === 'ton') return null;
  if (from === to) return value;
  if (!weightRatios[from] || !weightRatios[to]) return null;
  const [a,b] = weightRatios[from], [c,d] = weightRatios[to];
  return roundDiv(value * a * d, b * c);
}
// A cent of rounding is allowed even for a small line; otherwise require
// <= 5 cents AND <= 1%. Weight is independently compared in pounds/counts.
function closeMoney(actual,expected) {
  if(actual===null||expected===null)return false;
  const delta=abs(actual-expected);
  return delta<=SCALE/100n||(delta<=SCALE/20n&&delta*100n<=abs(expected));
}
function closeWeight(actual,expected,unit,printed=[]){
  if(actual===null||expected===null)return false;
  const delta=abs(actual-expected);
  if(unit==='ea')return delta===0n;
  const pounds=convert(delta,unit,'lb');
  if(pounds===null)return false;
  if(['kg','short_ton','long_ton','metric_ton'].includes(unit)&&printed.length){
    // Use the coarsest printed precision before conversion to avoid double rounding.
    // 23 lb allows 0.01 long ton, without permitting whole-ton errors.
    const digits=Math.min(...printed.map(v=>String(v).split('.')[1]?.length||0));
    return delta<=SCALE/10n**BigInt(digits)&&pounds<=23n*SCALE;
  }
  return pounds<=SCALE/20n&&delta*100n<=abs(expected);
}
function scrubText(value){
  if(typeof value!=='string')return null;
  const safe=value.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[redacted]')
    .replace(/(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}\b/g,'[redacted]')
    .replace(/\b(?:DL|driver.?s? license|license plate|plate|account|SSN|ID)\b\s*[:#-]?\s*(?=[A-Z0-9-]*\d)[A-Z0-9-]+\b/gi,'[redacted]')
    .replace(/\b(?:\d{3}-\d{2}-\d{4}|[A-Z]\d{8,}|\d{7,})\b/gi,'[redacted]')
    .replace(/\b\d{1,6}\s+(?:[A-Za-z0-9.'-]+\s+){1,5}(?:street|st|road|rd|avenue|ave|drive|dr|lane|ln|blvd|boulevard|court|ct)\b/gi,'[redacted]');
  return safe.trim().slice(0,160)||null;
}
function validDate(value, now) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value && +date <= now;
}

function verifyTicket(extraction, { facility = null, now = Date.now() } = {}) {
  if (!validateSchema(extraction)) throw Object.assign(new Error('Ticket extraction failed schema validation.'), { status: 422, code: 'ticket_invalid_extraction' });
  const meta = extraction.ticket_meta;
  facility = matchFacility({name:meta.yard_name_raw,city:meta.yard_city,state:meta.yard_state,zip:meta.yard_zip}, facility ? [facility] : []).facility;
  const reasons = [];
  const ticketTotal = scaled(extraction.ticket_total);
  if (extraction.document_kind !== 'single_ticket') reasons.push('DOCUMENT_NOT_SINGLE_TICKET');
  if (extraction.source_appearance !== 'camera_or_document') reasons.push('DOCUMENT_ORIGIN_REVIEW');
  if (!validDate(meta.ticket_date, now)) reasons.push('DATE_UNVERIFIED');
  if (meta.currency !== 'USD') reasons.push('CURRENCY_UNVERIFIED');
  if (meta.ocr_confidence < CONFIDENCE) reasons.push('LOW_OCR_CONFIDENCE');
  if (!facility?.yard_id || !facility?.region_county || !facility?.source_group || !facility?.approval_reference) reasons.push('UNVERIFIED_FACILITY');
  if (extraction.line_items.length === 0) reasons.push('NO_LINE_ITEMS');
  if (extraction.pii_detected_boxes.some(box => box.x + box.width > 1.000001 || box.y + box.height > 1.000001)) reasons.push('PII_BOX_INVALID');

  let total = 0n, allTotals = true;
  const lines = extraction.line_items.map((line, index) => {
    const issues = [];
    const gross = scaled(line.gross_wt), tare = scaled(line.tare_wt), net = scaled(line.net_wt);
    const price = scaled(line.unit_price), deductions = scaled(line.deductions), paid = scaled(line.line_total);
    if (line.ocr_confidence < CONFIDENCE) issues.push('LOW_LINE_CONFIDENCE');
    if ((gross !== null && tare !== null && (gross < tare || !closeWeight(net, gross - tare,line.wt_unit,[line.gross_wt,line.tare_wt,line.net_wt]))) || (gross !== null && tare === null) || (gross === null && tare !== null)) issues.push('WEIGHT_MISMATCH_OR_INCOMPLETE');
    if (net === null || net <= 0n || price === null || price <= 0n || !line.wt_unit || !line.price_unit) issues.push('MISSING_QUANTITY_OR_RATE');
    if (line.wt_unit === 'ea' && net !== null && net % SCALE !== 0n) issues.push('NON_INTEGER_COUNT');
    let payable = net, moneyDeduction = 0n;
    if (line.deduction_type === 'money') {
      if (deductions === null || line.deduction_unit !== null) issues.push('DEDUCTION_UNVERIFIED');
      else moneyDeduction = deductions;
    } else if (line.deduction_type === 'weight') {
      const quantity = convert(deductions, line.deduction_unit, line.wt_unit);
      if (quantity === null || net === null || quantity >= net) issues.push('DEDUCTION_UNVERIFIED');
      else payable = net - quantity;
    } else if (line.deduction_type !== 'none' || (deductions !== null && deductions !== 0n) || line.deduction_unit !== null) {
      issues.push('DEDUCTION_UNVERIFIED');
    }
    const pricedQty = convert(payable, line.wt_unit, line.price_unit);
    let expected = pricedQty === null || price === null ? null : roundDiv(pricedQty * price, SCALE);
    if (expected !== null) expected = expected >= moneyDeduction ? expected - moneyDeduction : null;
    if (!closeMoney(paid, expected)) issues.push('LINE_TOTAL_MISMATCH');
    if (paid === null) allTotals = false; else total += paid;
    const resolved = resolveGrade(line.raw_label, facility);
    const label=scrubText(line.raw_label);
    if (!resolved.grade) issues.push('GRADE_UNRESOLVED');
    const netLb = convert(net, line.wt_unit, 'lb');
    const normalizedUnit = netLb !== null ? 'lb' : line.wt_unit === 'ea' ? 'ea' : null;
    const measure = netLb ?? (normalizedUnit === 'ea' ? net : null);
    const realized = paid !== null && measure !== null && measure > 0n ? roundDiv(paid * SCALE, measure) : null;
    if (normalizedUnit === null || realized === null) issues.push('UNSUPPORTED_OR_AMBIGUOUS_UNIT');
    const handling = assessResidentHandling({ objectName: getMaterial(resolved.material)?.name || '', objectMaterial: getMaterial(resolved.material), primaryMaterial: null, isElectronics: getMaterial(resolved.material)?.family === 'electronics', observation: null });
    return {
      line_index: index, raw_label: label, material_id: resolved.material, grade_id: resolved.grade,
      catalog_version: CATALOG_VERSION, gross_wt: canonical(gross), tare_wt: canonical(tare), net_wt: canonical(net), wt_unit: line.wt_unit, ocr_confidence: line.ocr_confidence,
      unit_price: canonical(price), price_unit: line.price_unit, deduction_type: line.deduction_type,
      deductions: canonical(deductions), deduction_unit: line.deduction_unit, line_total: canonical(paid), expected_line_total: canonical(expected),
      normalized_quantity: canonical(measure), normalized_unit: normalizedUnit,
      realized_unit_price: canonical(realized),
      issues,
      guidance: handling.message || 'Keep comparable grades separate and confirm the accepted trade grade and weight before sale.',
    };
  });
  if (!allTotals || !closeMoney(ticketTotal, total)) reasons.push('TICKET_TOTAL_MISMATCH');
  if (lines.some(line => line.issues.length)) reasons.push('LINE_REVIEW_REQUIRED');
  const mathIssues = lines.some(line => line.issues.some(issue => !['GRADE_UNRESOLVED', 'LOW_LINE_CONFIDENCE'].includes(issue))) || reasons.includes('TICKET_TOTAL_MISMATCH');
  const status = reasons.length === 0 ? 'verified_math_and_yard' :
    reasons.includes('UNVERIFIED_FACILITY') && !mathIssues && reasons.every(reason => ['UNVERIFIED_FACILITY', 'LINE_REVIEW_REQUIRED'].includes(reason)) && lines.every(line => line.issues.every(issue => issue === 'GRADE_UNRESOLVED')) ? 'unverified_facility' : 'needs_review';
  // The receipt may be legitimate, but OCR, arithmetic and a matched yard are not independent settlement proof.
  const ticketNumber=normalize(meta.ticket_number).replace(/[^a-z0-9]/g,'');
  const composite = ticketNumber && validDate(meta.ticket_date, now) && ticketTotal !== null && normalize(meta.yard_name_raw)
    ? sha(JSON.stringify([facility?.yard_id || [normalize(meta.yard_name_raw), normalize(meta.yard_city), normalize(meta.yard_state), normalize(meta.yard_zip)], ticketNumber, meta.ticket_date, canonical(ticketTotal)]))
    : null;
  const weightKeys=lines.map(l=>l.normalized_unit&&l.normalized_quantity?l.normalized_unit+':'+l.normalized_quantity:null);
  const sameSale=facility?.yard_id&&validDate(meta.ticket_date,now)&&ticketTotal!==null&&weightKeys.length&&!weightKeys.includes(null)
    ?sha(JSON.stringify([facility.yard_id,meta.ticket_date,canonical(ticketTotal),weightKeys.sort()])):null;
  return {
    status, reasons, math_consistent: !mathIssues && lines.length > 0,
    composite_key: composite, same_sale_key:sameSale, ticket_date: validDate(meta.ticket_date, now) ? meta.ticket_date : null,
    yard_id: facility?.yard_id || null, yard_name: scrubText(facility?.display_name || meta.yard_name_raw), region_county: facility?.region_county || null,
    source_group: facility?.source_group || null,
    ticket_total: canonical(ticketTotal), currency: meta.currency, ocr_confidence: meta.ocr_confidence, document_kind: extraction.document_kind, source_appearance: extraction.source_appearance, lines,
    // Only coordinates and categories were requested from OCR; no raw images or PII values are persisted.
    pii_redaction_status: 'raw_document_not_retained', pii_box_count: extraction.pii_detected_boxes.length,
    pii_detected_boxes: extraction.pii_detected_boxes.map(({kind,page,x,y,width,height}) => ({kind,page,x,y,width,height})),
    reward_status: status === 'verified_math_and_yard' ? 'pending_corroboration' : 'ineligible_review',
  };
}

// True image fingerprint: 32x32 luminance resample + low-frequency DCT, not a hash of the file bytes.
function imagePHashes(bytes,mimeType){
  const img=require('./ticket-image').decodeTicketImage(bytes,mimeType);
  function grid(crop){
    const n=32,dx=img.width*crop,dy=img.height*crop,x0=(img.width-dx)/2,y0=(img.height-dy)/2,out=[];
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){
      const sx=Math.floor(x0+x*dx/n),ex=Math.min(img.width,Math.max(sx+1,Math.ceil(x0+(x+1)*dx/n)));
      const sy=Math.floor(y0+y*dy/n),ey=Math.min(img.height,Math.max(sy+1,Math.ceil(y0+(y+1)*dy/n)));
      let sum=0,count=0;
      for(let py=sy;py<ey;py++)for(let px=sx;px<ex;px++){const at=(py*img.width+px)*4;sum+=.299*img.data[at]+.587*img.data[at+1]+.114*img.data[at+2];count++;}
      out.push(sum/count);
    }
    return out;
  }
  function hashGrid(pixels){
    const coeff=[];
    for(let v=0;v<8;v++)for(let u=0;u<8;u++){
      let sum=0;
      for(let y=0;y<32;y++)for(let x=0;x<32;x++)sum+=pixels[y*32+x]*Math.cos((2*x+1)*u*Math.PI/64)*Math.cos((2*y+1)*v*Math.PI/64);
      coeff.push(sum);
    }
    const ordered=coeff.slice(1).sort((a,b)=>a-b),median=ordered[Math.floor(ordered.length/2)];
    return '0'+coeff.slice(1).map(v=>v>median?'1':'0').join('');
  }
  const hashes=[];
  for(const crop of [1,.95,.90]){
    let pixels=grid(crop);
    for(let rotation=0;rotation<4;rotation++){
      hashes.push(hashGrid(pixels));
      pixels=Array.from({length:1024},(_,i)=>pixels[(31-i%32)*32+Math.floor(i/32)]);
    }
  }
  return [...new Set(hashes)];
}
function fingerprintDocument(bytes, mimeType) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Error('Missing document.');
  if (['image/jpeg','image/png'].includes(mimeType)) {
    const variants=imagePHashes(bytes,mimeType);
    return { document_hash: sha(bytes), perceptual_hash: variants[0], perceptual_hash_variants:variants, fingerprint_method: 'sha256+dct_phash64' };
  }
  if (mimeType === 'application/pdf' && bytes.subarray(0,5).toString() === '%PDF-') {
    return { document_hash: sha(bytes), perceptual_hash: null, perceptual_hash_variants:[], fingerprint_method: 'sha256_only_pdf' };
  }
  throw new Error('Unsupported or invalid document type.');
}

module.exports = { verifyTicket, fingerprintDocument, validateSchema, normalize, schema, scrubText, closeMoney, closeWeight };
