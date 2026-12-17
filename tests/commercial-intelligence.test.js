'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const catalog = require('../server/material-catalog');
const { evaluateMaterial } = require('../server/material-policy');
const { validateBuyerRate } = require('../server/buyer-rate-book');
const { prepareBuyerRateImport } = require('../server/buyer-rate-import');
const { parseCatalog, observeCatalog } = require('../server/buyer-public-catalog');
const { referenceRates } = require('../server/buyer-catalog-service');
const { calculateRecovery } = require('../server/recovery-economics');
const { referenceOptions, indicativeValuation, approvedValuation, discoveryValuation } = require('../server/resident-valuation');
const { parseIdentification } = require('../server/asset-identification');

const now = Date.parse('2026-11-25T12:00:00Z');

test('public catalog preserves original rows and only eligible fresh USD rates can inform an estimate', async () => {
  const row = (grade, price) => `<li><span class="list-pricing__list__item">${grade}</span><span class="list-pricing__list__action">${price}</span></li>`;
  const first = row('No. 1 Copper', '3.50/LB');
  const duplicate = first + first;
  const html = `<p>Last updated: 11/25/2026 6:30 AM CT</p><h3>Nonferrous prices</h3><ul class="list-pricing">
    ${duplicate}${row('Unknown new grade', '$10-$12/each')}${row('Cast Aluminum', 'call for pricing')}
    ${row('6063 Aluminum', '0.90/LB')}${row('Clean Lead', '0.50/LB')}${row('Alum / Copper Reefers (w/FE)', '1.75/LB')}</ul>
    <h3>Ferrous Scrap Metal Prices</h3><ul class="list-pricing">${row('#2 Prepared', '15.40/CWT')}</ul>`;
  const parsed = parseCatalog('cmc-orlando', html);
  assert.deepEqual(parsed.counts, { published: 6, quote_required: 1, unparsed: 0 });
  assert.equal(parsed.rows.find((entry) => entry.unit === 'CWT').lowPerLb, 0.154);
  assert.equal(parsed.rows.find((entry) => entry.unit === 'EACH').lowPerLb, null);
  assert.equal(parsed.rows.find((entry) => entry.unit === 'EACH').rawPrice, '$10-$12/each');
  assert.equal(parsed.rows.find((entry) => entry.unit === 'EACH').materialId, null);
  assert.equal(parsed.rows.find((entry) => entry.grade === '6063 Aluminum').materialId, 'aluminum_scrap');
  assert.equal(parsed.rows.find((entry) => entry.grade === 'Clean Lead').materialId, 'lead');
  assert.equal(parsed.rows.find((entry) => entry.grade === 'Alum / Copper Reefers (w/FE)').materialId, null);
  assert.equal(parsed.rows.find((entry) => entry.grade === '#2 Prepared').materialId, 'ferrous_steel');
  const unknownGroup = parseCatalog('cmc-orlando', html.replace('Ferrous Scrap Metal Prices', 'Unlabelled Metal Prices'));
  assert.equal(unknownGroup.rows.find((entry) => entry.grade === '#2 Prepared').materialId, null);
  assert.throws(() => parseCatalog('cmc-orlando', '<html><body>maintenance</body></html>'), /layout/);
  assert.throws(() => parseCatalog('cmc-orlando', html.replace(duplicate, first + row('No. 1 Copper', '4.50/LB'))), /Conflicting/);

  const snapshot = { ...parsed, approval: 'fixture', sourceId: 'cmc-orlando', observedAt: new Date(now).toISOString() };
  const usable = referenceRates([snapshot], now, () => 'fixture');
  assert.equal(usable.length, 3);
  assert.equal(usable.some((rate) => rate.materialId === 'lead'), false);
  assert.deepEqual(referenceRates([snapshot], now + 36 * 60 * 60 * 1000, () => 'fixture'), []);
  assert.deepEqual(referenceRates([snapshot], now, () => null), []);
  assert.deepEqual(referenceRates([snapshot], now, () => 'different approval'), []);
  const denyFetch = async () => { throw new Error('Permission-pending source should not make a request.'); };
  assert.equal((await observeCatalog('rockaway', null, denyFetch)).status, 'permission_pending');
  assert.equal((await observeCatalog('boardsort', 'fixture', denyFetch)).status, 'permission_pending');
  assert.equal((await observeCatalog('cmc-orlando', 'fixture', async () => new Response('', { status: 403 }))).status, 'unavailable');
});

const rate = {
  rateId: 'test-rate',
  buyerId: 'test-buyer',
  materialId: 'aluminum_ubc',
  tradeGrade: 'UBC',
  evidenceReference: 'test-evidence',
  verifiedBy: 'test-operator',
  verified: true,
  active: true,
  currency: 'USD',
  unit: 'lb',
  pricePerLb: 1,
  minWeightLb: 10,
  maxWeightLb: 1000,
  effectiveAt: '2026-11-24T12:00:00Z',
  expiresAt: '2026-11-26T12:00:00Z'
};

const assessment = {
  material: 'aluminum cans',
  confidence: 0.95,
  hazardDetected: false,
  safetyConfirmed: true,
  purchasingEnabled: true,
  preparationRequired: false
};

test('supplier quote intake normalizes all channels without authorizing a rate', () => {
  const row = { ...rate, buyerName: 'Test Buyer', facility: 'Test Yard, Florida' };
  const input = { sourceReference: 'quote-1', authorizationReference: 'supplier approval-1' };
  const manual = prepareBuyerRateImport({ ...input, sourceKind: 'manual_quote', rows: [row] }, now);
  assert.match(manual.fingerprint, /^[0-9a-f]{64}$/);
  assert.equal(manual.candidates[0].verifiedBy, undefined);
  assert.equal(manual.candidates[0].active, false);
  assert.equal(validateBuyerRate({ ...manual.candidates[0], active: true, verified: true, verifiedBy: 'operator' }, now).reason, 'IMPORT_REVIEW_REQUIRED');

  const csv = '\uFEFFrateId,buyerId,buyerName,facility,materialId,tradeGrade,evidenceReference,currency,unit,pricePerLb,minWeightLb,maxWeightLb,effectiveAt,expiresAt\r\n'
    + 'test-rate,test-buyer,Test Buyer,"Test Yard, Florida",aluminum_ubc,UBC,test-evidence,USD,lb,1.0,10,1000,2026-11-24T07:00:00-05:00,2026-11-26T12:00:00Z\r\n';
  for (const sourceKind of ['spreadsheet', 'scheduled_report']) {
    const parsed = prepareBuyerRateImport({ ...input, sourceKind, csv }, now);
    const normalized = prepareBuyerRateImport({ ...input, sourceKind, rows: [row] }, now);
    assert.deepEqual(parsed, normalized);
    assert.notEqual(parsed.fingerprint, manual.fingerprint);
    assert.ok(prepareBuyerRateImport({ ...input, sourceKind, csv: csv.replace('"Test Yard, Florida"', 'Test Yard, Florida') }, now).error);
  }
});

test('supplier imports reject duplicate, stale, malformed and unauthorized inputs', () => {
  const row = { ...rate, buyerName: 'Test Buyer', facility: 'Test Yard' };
  const input = { sourceKind: 'scheduled_report', sourceReference: 'message-quote-1', authorizationReference: 'documented permission', rows: [row] };
  assert.ok(prepareBuyerRateImport({ ...input, authorizationReference: '' }, now).error);
  assert.deepEqual(prepareBuyerRateImport({ ...input, rows: [row, row] }, now).errors, [{ row: 2, reason: 'DUPLICATE_RATE' }]);
  for (const [fields, reason] of [
    [{ expiresAt: '2026-11-25T00:00:00Z' }, 'RATE_EXPIRED'],
    [{ unit: 'cwt' }, 'UNSUPPORTED_RATE_UNIT'],
    [{ pricePerLb: '=2+2' }, 'INCOMPLETE_RATE'],
    [{ expiresAt: '2027-02-30T12:00:00-05:00' }, 'INCOMPLETE_RATE'],
  ]) {
    assert.deepEqual(prepareBuyerRateImport({ ...input, rows: [{ ...row, ...fields }] }, now).errors, [{ row: 1, reason }]);
  }
});

const recovery = {
  buyerRate: rate,
  materialAssessment: assessment,
  tradeGrade: 'UBC',
  weightLowLb: 200,
  weightHighLb: 220,
  processingCostCents: 1500,
  transportCostCents: 500,
  additionalCostCents: 500,
  minimumContributionCents: 1000
};

test('catalog identities are unique', () => {
  const ids = catalog.MATERIALS.map(m => m.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('catalog recognizes normalized aliases', () => {
  assert.equal(catalog.classifyMaterial(' ALUMINUM CANS ').id, 'aluminum_ubc');
});

test('unknown material stays unknown', () => {
  assert.equal(catalog.classifyMaterial('unknown object'), null);
});

test('catalog records are immutable', () => {
  assert.ok(Object.isFrozen(catalog.MATERIALS));
  for (const material of catalog.MATERIALS) {
    assert.ok(Object.isFrozen(material));
    assert.ok(Object.isFrozen(material.aliases));
  }
});

const policyCases = [
  ['eligible', {}, 'ACCEPTABLE'],
  ['battery', {material:'lithium battery'}, 'SAFETY_HOLD'],
  ['circuit board', {material:'circuit board'}, 'REVIEW_REQUIRED'],
  ['unknown', {material:'unknown'}, 'REVIEW_REQUIRED'],
  ['low confidence', {confidence:0.5}, 'REVIEW_REQUIRED'],
  ['invalid confidence', {confidence:2}, 'REVIEW_REQUIRED'],
  ['disabled', {purchasingEnabled:false}, 'NOT_PURCHASING'],
  ['preparation', {preparationRequired:true}, 'PREPARATION_REQUIRED'],
  ['missing rate', {buyerRateVerified:false}, 'REVIEW_REQUIRED'],
  ['hazard', {hazardDetected:true}, 'SAFETY_HOLD'],
  ['unconfirmed safety', {safetyConfirmed:false}, 'REVIEW_REQUIRED'],
  ['missing safety', {hazardDetected:undefined}, 'REVIEW_REQUIRED'],
  ['missing preparation', {preparationRequired:undefined}, 'REVIEW_REQUIRED']
];

for (const [name, changes, expected] of policyCases) {
  test('policy: ' + name, () => {
    const result = evaluateMaterial({
      ...assessment,
      buyerRateVerified:true,
      ...changes
    });
    assert.equal(result.decision, expected);
    assert.equal(result.offerAuthorized, false);
  });
}

const rateCases = [
  ['valid', {}, true],
  ['expired', {expiresAt:'2026-11-25T12:00:00Z'}, false],
  ['unverified', {verified:false}, false],
  ['inactive', {active:false}, false],
  ['negative price', {pricePerLb:-1}, false],
  ['zero price', {pricePerLb:0}, false],
  ['unknown material', {materialId:'unknown'}, false],
  ['missing evidence', {evidenceReference:''}, false],
  ['invalid weight', {minWeightLb:2000}, false],
  ['wrong currency', {currency:'EUR'}, false],
  ['wrong unit', {unit:'kg'}, false],
  ['future rate', {effectiveAt:'2026-11-25T13:00:00Z'}, false],
  ['invalid expiration', {expiresAt:'invalid'}, false]
];

for (const [name, changes, expected] of rateCases) {
  test('buyer rate: ' + name, () => {
    assert.equal(validateBuyerRate({...rate,...changes},now).valid,expected);
  });
}

test('economics: exact allocation and contribution', () => {
  const result = calculateRecovery(recovery,now);
  assert.equal(result.eligible,true);
  assert.equal(result.offerAuthorized,false);
  assert.equal(result.estimatedGrossCents,20000);
  assert.equal(result.estimatedResidentCents,6000);
  assert.equal(result.estimatedDriverCents,2000);
  assert.equal(result.estimatedCompanyCents,12000);
  assert.equal(result.operatingCostCents,2500);
  assert.equal(result.estimatedContributionCents,9500);
});

const rejectionCases = [
  ['excessive costs', {processingCostCents:15000}],
  ['missing costs', {processingCostCents:undefined}],
  ['negative costs', {processingCostCents:-1}],
  ['wrong grade', {tradeGrade:'OTHER'}],
  ['invalid weight', {weightLowLb:-1}],
  ['below buyer minimum', {weightLowLb:5}],
  ['above buyer maximum', {weightHighLb:2000}],
  ['hazard', {materialAssessment:{...assessment,hazardDetected:true}}],
  ['missing rate', {buyerRate:null}],
  ['material mismatch', {materialAssessment:{...assessment,material:'brass'}}],
  ['invalid minimum', {minimumContributionCents:0}],
  ['expired rate', {buyerRate:{...rate,expiresAt:'2026-11-25T12:00:00Z'}}]
];

for (const [name, changes] of rejectionCases) {
  test('economics rejects: ' + name, () => {
    const result = calculateRecovery({...recovery,...changes},now);
    assert.equal(result.eligible,false);
    assert.equal(result.offerAuthorized,false);
  });
}
test('reference grades expire and exclude incompatible and restricted assets', () => {
  const board = { acquisition: { inventoryAllowed: true }, acquisitionCategory: 'circuit_board' };
  const copper = { acquisition: { inventoryAllowed: true }, acquisitionCategory: 'raw_metal', materialCatalogIds: ['copper_scrap'] };
  const current = Date.parse('2026-11-28T12:00Z');
  const rates = [
    { id: 'board', grade: 'Laptop motherboard', materialId: 'circuit_board', pricePerLb: 6.50, expiresAt: '2026-12-04T05:00Z' },
    { id: 'copper', grade: 'No. 1 copper', materialId: 'copper_scrap', pricePerLb: 4.50, expiresAt: '2026-12-02T05:00Z' },
  ].map((rate) => ({ ...rate, sourceType: 'published_reference', publishedOn: '2026-11-27' }));
  assert.deepEqual(referenceOptions(board, current, rates), { estimateAvailable: true, materialLabel: 'Circuit boards' });
  assert.equal(referenceOptions(copper, current, rates).estimateAvailable, true);
  assert.equal(referenceOptions(copper, Date.parse('2026-12-03T12:00Z'), rates).estimateAvailable, false);
  assert.equal(referenceOptions({ ...board, objectName: 'CRT monitor' }, current, rates).estimateAvailable, false);
  assert.equal(referenceOptions({ ...board, safetyHold: true }, current, rates).estimateAvailable, false);
  assert.equal(referenceOptions(board, Date.parse('2026-12-04T05:00Z'), rates).estimateAvailable, false);
  assert.match(indicativeValuation(board, {}, current, rates.slice(1)).error, /pending/);
  assert.match(indicativeValuation(board, {}, current, [...rates, { ...rates[0], grade: 'Another category', id: 'another' }]).error, /pending/);
  assert.match(indicativeValuation(board, { gradeId: 'board' }, current, rates).error, /valid weight/);
});

test('a published reference can never be validated as an acquisition quote', () => {
  assert.equal(validateBuyerRate({ sourceType: 'published_reference', verified: true }).reason, 'REFERENCE_RATE_ONLY');
  assert.equal(approvedValuation({ acquisition: { inventoryAllowed: true }, acquisitionCategory: 'circuit_board' }, {
    id: 'fixture', approved_by: 'operator', buyer_rate: { sourceType: 'published_reference' },
  }), null);
});

test('buyer grade scenarios cover representative metals, electronics and motors', () => {
  const cases = [
    ['Copper pipe', 'raw_metal', 'copper_scrap'],
    ['Bare bright wire', 'raw_metal', 'bare_copper_wire'],
    ['Brass fittings', 'raw_metal', 'brass'],
    ['Sheet aluminum', 'raw_metal', 'aluminum_scrap'],
    ['Aluminum cans', 'raw_metal', 'aluminum_ubc'],
    ['Printed circuit board', 'circuit_board', 'circuit_board'],
    ['CPU', 'electronics', 'processor'],
    ['RAM module', 'electronics', 'computer_memory'],
    ['Gold connector ends', 'electronics', 'connector_scrap'],
    ['Small electric motor', 'industrial_component', 'electric_motor'],
  ];
  const now = Date.parse('2026-11-28T12:00Z');
  for (const [objectName, category, materialId] of cases) {
    const gradeId = 'fixture-grade';
    const rates = [{ id: gradeId, materialId, grade: 'Test grade', pricePerLb: 2,
      sourceType: 'published_reference', publishedOn: '2026-11-27', expiresAt: '2026-12-02T05:00Z' }];
    const asset = parseIdentification({ recoverable_object: true, object_name: objectName,
      evidence_origin: 'camera_scene', acquisition_category: category, handling_observation: 'none_visible',
      assembly_state: 'component', confidence: 0.85, recovery_pathway: 'material_recycling' });
    const options = referenceOptions(asset, now, rates);
    assert.equal(options.buyer, undefined);
    assert.equal(options.estimateAvailable, true, objectName);
    const quote = indicativeValuation(asset, { gradeId, weightLowLb: 1, weightHighLb: 2,
      weightBasis: 'resident_estimate', nonPayablePercent: 0, weightEvidence: 'Fixture method' }, now, rates);
    assert.equal(quote.weightEvidence, 'Fixture method');
    assert.equal(quote.countsTowardThreshold, false);
  }
});

test('a computer motherboard uses a board grade even when copper is visible', () => {
  const { matchingMaterials } = require('../server/resident-valuation');
  const asset = parseIdentification({
    recoverable_object: true, object_name: 'computer motherboard', primary_material: 'copper',
    evidence_origin: 'camera_scene', acquisition_category: 'electronics',
    handling_observation: 'ordinary_component_risk', assembly_state: 'assembly',
    confidence: 0.88, recovery_pathway: 'component_recovery',
  });
  assert.equal(asset.pricingMaterialId, 'circuit_board');
  assert.deepEqual(matchingMaterials(asset), ['circuit_board']);
});

test('ordinary solder or unknown chemistry does not exclude a printed circuit board', () => {
  const board = { recoverable_object: true, object_name: 'Printed circuit board',
    evidence_origin: 'camera_scene', acquisition_category: 'circuit_board', handling_observation: 'ordinary_component_risk',
    primary_material: 'pcb', secondary_materials: ['lead', 'lithium battery'], assembly_state: 'component',
    confidence: 0.88, recovery_pathway: 'specialist_review' };
  const normal = parseIdentification(board);
  assert.equal(normal.pricingMaterialId, 'circuit_board');
  assert.equal(normal.handlingStatus, 'ordinary_component');
  assert.equal(normal.acquisition.inventoryAllowed, true);
  assert.equal(normal.recoveryPathway, 'component_recovery');
  for (const observation of ['visible_residue', 'damaged_or_leaking']) {
    assert.equal(parseIdentification({ ...board, handling_observation: observation }).acquisition.inventoryAllowed, false);
  }
  for (const objectName of ['Lithium battery', 'CRT monitor', 'Transformer', 'Asbestos panel']) {
    assert.equal(parseIdentification({ ...board, object_name: objectName }).acquisition.inventoryAllowed, false);
  }
  const laptop = parseIdentification({ ...board, object_name: 'Laptop', acquisition_category: 'electronics', assembly_state: 'complete_product' });
  assert.equal(referenceOptions(laptop, Date.parse('2026-11-28T12:00Z')).estimateAvailable, false);
  const household = parseIdentification({ ...board, object_name: 'Kitchen chair', acquisition_category: 'general_goods' });
  assert.equal(household.acquisition.inventoryAllowed, false);
});

test('legacy electronic assemblies use a whole-object quote category, never constituent copper prices', () => {
  const { matchingMaterials } = require('../server/resident-valuation');
  const base = { acquisition: { inventoryAllowed: true }, acquisitionCategory: 'electronics',
    assemblyState: 'component', evidenceOrigin: 'camera_scene', handlingStatus: 'ordinary_component', safetyHold: false };
  const fixtures = [
    ['Circuit Board Assembly', null, 'circuit_board'],
    ['Printed circuit board assembly', null, 'circuit_board'],
    ['DVD±R/RW Writer Drive', null, 'electronics_parts'],
    ['Heat pipe thermal management component assembly', 'copper_scrap', 'electronics_parts'],
  ];
  for (const [objectName, pricingMaterialId, expected] of fixtures) {
    const asset = { ...base, objectName, pricingMaterialId };
    assert.deepEqual(matchingMaterials(asset), [expected]);
    assert.deepEqual(matchingMaterials({ ...asset, safetyHold: true }), []);
    assert.deepEqual(matchingMaterials({ ...asset, evidenceOrigin: 'screen_or_print' }), []);
    assert.deepEqual(matchingMaterials({ ...asset, handlingStatus: 'damaged_or_leaking' }), []);
    assert.deepEqual(matchingMaterials({ ...asset, acquisition: { inventoryAllowed: false } }), []);
  }
  assert.deepEqual(matchingMaterials({ ...base, objectName: 'Unknown copper assembly', pricingMaterialId: 'copper_scrap' }), []);
});

test('discovery valuation is deterministic, bounded, and keeps streak and God-roll feedback non-cash', () => {
  const asset = {
    acquisitionCategory: 'raw_metal', pricingMaterialId: 'copper_scrap',
    primaryMaterial: 'Copper', assemblyState: 'loose_material',
  };
  const first = discoveryValuation(asset, 'capture-one', 1);
  const streak = discoveryValuation(asset, 'capture-two', 4);
  const godOffer = discoveryValuation(asset, '127', 4);

  assert.equal(first.residentLowUsd, null);
  assert.equal(first.residentHighUsd, first.residentLowUsd);
  assert.equal(first.countsTowardThreshold, false);
  assert.equal(first.estimateSource, 'pending');
  assert.equal(streak.streakMultiplier, 1.25);
  assert.equal(streak.residentLowUsd, first.residentLowUsd);
  assert.equal(godOffer.godOffer, true);
  assert.equal(godOffer.residentLowUsd, first.residentLowUsd);
  assert.equal(discoveryValuation({}, 'unknown').residentLowUsd, null);
});
test('laptop reference uses recovery economics, never credits a sample or stale quote', () => {
  const at = Date.parse('2026-12-17T00:00:00Z');
  const asset = { acquisitionCategory: 'circuit_board', objectName: 'Laptop motherboard',
    assemblyState: 'component', evidenceOrigin: 'camera_scene', confidence: 0.9,
    pricingMaterialId: 'circuit_board', acquisition: { inventoryAllowed: true }, secondaryMaterials: ['Copper', 'CPU'] };
  const rate = { grade: 'Laptop Motherboards', materialId: 'circuit_board', pricePerLb: 8,
    sourceType: 'published_reference', publishedOn: '2026-12-16', expiresAt: '2026-12-18T00:00:00Z' };
  const prior = process.env.VERCEL_ENV;
  try {
    process.env.VERCEL_ENV = 'preview';
    const compare = (item, rates, now = at) => discoveryValuation(item, 'sample', 4, rates, now);
    const current = compare(asset, [rate]);
    assert.equal(current.residentLowUsd, 0.85);
    assert.equal(current.countsTowardThreshold, false);
    assert.equal(current.exampleUsd, null);
    const sample = compare(asset, []);
    assert.equal(sample.residentLowUsd, null);
    assert.equal(sample.exampleUsd, 0.69);
    assert.equal(compare(asset, [rate], Date.parse('2026-12-24T00:00:00Z')).exampleUsd, null);
    assert.equal(compare(asset, [{ ...rate, grade: 'Server motherboard' }]).residentLowUsd, null);
    assert.equal(compare(asset, [{ ...rate, expiresAt: new Date(at).toISOString() }]).residentLowUsd, null);
    for (const change of [{ safetyHold: true }, { evidenceOrigin: 'uncertain' }, { confidence: 0.2 }, { objectName: 'Circuit board' }]) {
      assert.equal(compare({ ...asset, ...change }, [rate]).residentLowUsd, null);
      assert.equal(compare({ ...asset, ...change }, []).exampleUsd, null);
    }
    process.env.VERCEL_ENV = 'production';
    assert.equal(compare(asset, []).exampleUsd, null);
  } finally {
    if (prior === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prior;
  }
});

test('preview comparisons never authorize payment or substitute pure metal rates', () => {
  const { scanComparison } = require('../server/resident-valuation');
  const asset = { objectName: 'Computer cooling assembly', confidence: 0.9,
    acquisitionCategory: 'electronics', recoverableObject: true, assemblyState: 'assembly',
    evidenceOrigin: 'camera_scene', safetyHold: true, handlingStatus: 'conditional' };
  const range = { typical_low_g: 100, typical_high_g: 200 };
  const at = Date.parse('2026-12-17');
  const prior = process.env.VERCEL_ENV;
  try {
    process.env.VERCEL_ENV = 'preview';
    const result = scanComparison(asset, range, [], at);
    assert.equal(result.lowCents, 4);
    assert.equal(result.highCents, 8);
    assert.equal(result.countsTowardThreshold, false);
    assert.equal(scanComparison(asset, range, [], Date.parse('2026-12-24')).highCents, undefined);
    assert.equal(scanComparison(asset, { typical_low_g: 10, typical_high_g: 2 }, [], at), null);
    assert.equal(scanComparison({ ...asset, handlingStatus: 'observed_damage' }, range, [], at), null);
    assert.equal(scanComparison({ ...asset, evidenceOrigin: 'uncertain' }, range, [], at), null);
    process.env.VERCEL_ENV = 'production';
    assert.equal(scanComparison(asset, range, [], at), null);
  } finally {
    if (prior === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prior;
  }
});
