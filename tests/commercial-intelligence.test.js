'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const catalog = require('../server/material-catalog');
const { evaluateMaterial } = require('../server/material-policy');
const { validateBuyerRate } = require('../server/buyer-rate-book');
const { calculateRecovery } = require('../server/recovery-economics');

const now = Date.parse('2026-11-25T12:00:00Z');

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
