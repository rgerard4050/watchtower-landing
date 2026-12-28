'use strict';

// Input adapters, not a second ingestion engine. The existing buyer-rate importer
// owns batch hashing, candidate review and persistence. Evidence never activates rates.
const { getMaterial, classifyMaterial, CATALOG_VERSION } = require('./material-catalog');
const { resolveFacility, resolveGrade, counties, validIdentity } = require('./facility-crosswalk');
const { parseQuoteTimestamp } = require('./buyer-rate-book');
// Auction records may be statewide; facility verification remains in the five-county pilot.
const floridaCounties = new Set('Alachua|Baker|Bay|Bradford|Brevard|Broward|Calhoun|Charlotte|Citrus|Clay|Collier|Columbia|DeSoto|Dixie|Duval|Escambia|Flagler|Franklin|Gadsden|Gilchrist|Glades|Gulf|Hamilton|Hardee|Hendry|Hernando|Highlands|Hillsborough|Holmes|Indian River|Jackson|Jefferson|Lafayette|Lake|Lee|Leon|Levy|Liberty|Madison|Manatee|Marion|Martin|Miami-Dade|Monroe|Nassau|Okaloosa|Okeechobee|Orange|Osceola|Palm Beach|Pasco|Pinellas|Polk|Putnam|Santa Rosa|Sarasota|Seminole|St. Johns|St. Lucie|Sumter|Suwannee|Taylor|Union|Volusia|Wakulla|Walton|Washington'.split('|').map(name=>name+', FL'));
const kinds = new Set(['county_contract_formula','closed_surplus_auction','voluntary_buyer_quote']);
const safeText = value => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 500
  && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() : null;
const decimal = value => typeof value === 'string' && /^\d{1,12}(?:\.\d{1,8})?$/.test(value) ? value : null;
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(k => keys.includes(k)) && keys.every(k => Object.hasOwn(value,k));
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value+'T00:00:00Z')) && new Date(value+'T00:00:00Z').toISOString().slice(0,10) === value;
const base = kind => ({source_type:kind, verified:false, active:false, benchmark_eligible:false, acquisition_authorized:false, catalog_version:CATALOG_VERSION});
function identityFields(row) {
  if (!exactKeys(row,['name','city','state','zip']) || !safeText(row.name) || (row.city !== null && !safeText(row.city))
    || row.state !== 'FL' || !validIdentity(row)) return null;
  return { name:safeText(row.name), city:row.city === null ? null : safeText(row.city), state:'FL', zip:row.zip };
}
const countyKeys = ['contract_id','county','material_label','index_name','index_basis','percentage','transport_arrangement','term_status','document_locator'];
const auctionKeys = ['platform','lot_id','state','county','material_label','closed_at','sale_status','sale_price_usd','price_basis','document_locator'];
const quoteKeys = ['quote_id','facility','raw_label','quoted_on','effective_at','expires_at','currency','unit','unit_price','min_weight_lb','max_weight_lb','document_locator'];
async function adaptEvidenceRow(kind, row, {rpc, prepareBuyerRateImport, now}) {
  if (kind === 'county_contract_formula') {
    if (!exactKeys(row,countyKeys) || !countyKeys.every(k=>safeText(row[k])) || !counties.has(row.county)
      || !decimal(row.percentage) || Number(row.percentage)>100 || Number(row.percentage)<=0
      || !['gross_ton','unit_not_explicit'].includes(row.index_basis)
      || !['documented_formula','conflicting_bid_terms'].includes(row.term_status)) return null;
    return {...base(kind), ...Object.fromEntries(countyKeys.map(k=>[k,safeText(row[k])])), material_id:classifyMaterial(row.material_label)?.id ?? null};
  }
  if (kind === 'closed_surplus_auction') {
    if (!exactKeys(row,auctionKeys) || !auctionKeys.filter(k=>k!=='county').every(k=>safeText(row[k]))
      || !['govdeals','gsa'].includes(row.platform) || row.state!=='FL' || (row.county!==null && !floridaCounties.has(row.county))
      || row.sale_status!=='sold' || !decimal(row.sale_price_usd) || Number(row.sale_price_usd)<=0
      || !['hammer_price','documented_total'].includes(row.price_basis)
      || !Number.isFinite(parseQuoteTimestamp(row.closed_at)) || parseQuoteTimestamp(row.closed_at)>now) return null;
    return {...base(kind), ...Object.fromEntries(auctionKeys.map(k=>[k,row[k]===null?null:safeText(row[k])])), unit:'lot',
      material_id:classifyMaterial(row.material_label)?.id ?? null};
  }
  if (kind !== 'voluntary_buyer_quote' || !exactKeys(row,quoteKeys)) return null;
  const identity = identityFields(row.facility);
  const effective = parseQuoteTimestamp(row.effective_at), expires = parseQuoteTimestamp(row.expires_at);
  if (!identity || !safeText(row.quote_id) || !safeText(row.raw_label) || !safeText(row.document_locator)
    || !validDate(row.quoted_on) || Date.parse(row.quoted_on+'T00:00:00Z')>now
    || !Number.isFinite(effective) || !Number.isFinite(expires) || expires<=effective
    || expires<=Date.parse(row.quoted_on+'T00:00:00Z')
    || row.currency!=='USD' || row.unit!=='lb' || !decimal(row.unit_price) || Number(row.unit_price)<=0
    || !decimal(row.min_weight_lb) || !decimal(row.max_weight_lb)
    || Number(row.max_weight_lb)<=0 || Number(row.max_weight_lb)<Number(row.min_weight_lb)) return null;
  const match = await resolveFacility(identity,rpc);
  const grade = resolveGrade(row.raw_label,match.facility);
  // Confirmed facility AND grade: validate via the existing buyer-rate importer at the
  // quote's effective time. Expired/future evidence remains historical, never a live rate.
  if (match.facility && grade.grade) {
    const review = prepareBuyerRateImport({sourceKind:'manual_quote',sourceReference:row.document_locator,
      authorizationReference:match.facility.approval_reference,rows:[{rateId:row.quote_id,buyerId:match.yard_id,
        buyerName:match.facility.display_name,facility:match.yard_id,materialId:grade.material,tradeGrade:grade.grade,
        evidenceReference:row.document_locator,currency:'USD',unit:'lb',pricePerLb:row.unit_price,
        minWeightLb:row.min_weight_lb,maxWeightLb:row.max_weight_lb,effectiveAt:row.effective_at,expiresAt:row.expires_at}]},effective);
    if (!review.fingerprint || !getMaterial(grade.material)) return null;
  }
  return {...base(kind), ...Object.fromEntries(quoteKeys.filter(k=>k!=='facility').map(k=>[k,safeText(row[k])])),
    facility_identity:identity, facility_status:match.facility_status, yard_id:match.yard_id,
    material_id:grade.material, grade_id:grade.grade, region_county:match.facility?.region_county ?? null,
    grade_status:grade.grade?'approved_mapping':'unverified_grade'};
}
module.exports = { kinds, safeText, exactKeys, adaptEvidenceRow };
