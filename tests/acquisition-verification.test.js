'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { decideReview, reviewReasons } = require('../server/secondary-review');
const { evaluateComparison } = require('../server/evidence-comparison');
const { beginPhoto, checkedPhotos } = require('../server/staging-verification');

const copper = { evidenceOrigin: 'camera_scene', confidence: 0.9, recoverableObject: true, pricingMaterialId: 'copper',
  acquisitionCategory: 'raw_metal', evidenceRequired: [], acquisition: { inventoryAllowed: true } };

test('review asks for a specific view and escalates instead of repeating the same request', () => {
  const ambiguous = { ...copper, confidence: 0.4, evidenceRequired: ['manufacturer_label'] };
  assert.deepEqual(reviewReasons(ambiguous), ['uncertain_identity', 'valuation_pending']);
  assert.deepEqual(decideReview(copper, ambiguous, {}), { outcome: 'needs_photo', instruction: 'manufacturer_label' });
  assert.deepEqual(decideReview(copper, ambiguous, { followup_sha256: 'requested' }), { outcome: 'exception' });
  assert.deepEqual(decideReview(copper, copper, {}), { outcome: 'complete', residentOutcome: 'valuation_pending' });
});

test('secondary confidence cannot clear a safety hold or conflicting materials', () => {
  assert.deepEqual(decideReview({ ...copper, safetyHold: true }, copper, {}), { outcome: 'exception' });
  assert.deepEqual(decideReview(copper, { ...copper, evidenceOrigin: 'screen_or_print' }, {}), { outcome: 'exception' });
  assert.equal(decideReview(copper, { ...copper, pricingMaterialId: 'brass' }, {}).outcome, 'needs_photo');
});

const manifest = [
  { assetId: 'copper-1', expectedQuantity: 1, originalPhotoIds: ['source-1'], stagingPhotoIds: ['stage-1'] },
  { assetId: 'brass-2', expectedQuantity: 1, originalPhotoIds: ['source-2'], stagingPhotoIds: ['stage-1'] },
];
const evidence = [
  { id: 'source-1', phase: 'original' }, { id: 'source-2', phase: 'original' },
  { id: 'stage-1', phase: 'staging' }, { id: 'pickup-1', phase: 'pickup' },
];
const matching = (photoIds) => ({
  allVisibleMaterialsAccountedFor: true, findings: [],
  items: manifest.map(({ assetId }) => ({ assetId, photoIds, outcome: 'matched', confidence: 0.96,
    apparentQuantity: 1, distinguishable: true, materialConsistency: 'consistent' })),
});

test('all distinguishable staged assets and both Resident checkpoints are required', () => {
  assert.equal(evaluateComparison(manifest, evidence, matching(['stage-1']), 'staging').visuallyMatched, true);
  assert.equal(evaluateComparison(manifest, evidence, matching(['pickup-1']), 'pickup').visuallyMatched, true);
  const noStagingPhoto = evidence.filter(({ phase }) => phase !== 'staging');
  assert.equal(evaluateComparison(manifest, noStagingPhoto, matching(['pickup-1']), 'pickup').visuallyMatched, false);
});

test('a pile, missing item, foreign photo and restricted material do not pass', () => {
  const response = matching(['stage-1']);
  response.items[0].distinguishable = false;
  response.items[1].outcome = 'possible_substitution';
  response.findings.push('restricted_material');
  const report = evaluateComparison(manifest, evidence, response, 'staging');
  assert.equal(report.visuallyMatched, false);
  assert.equal(report.needsMoreEvidence, true);
  assert.equal(report.items[0].outcome, 'additional_evidence_required');
  assert.equal(report.items[1].outcome, 'possible_substitution');
  assert.deepEqual(report.findings, ['restricted_material']);
  const incomplete = matching(['foreign']);
  incomplete.items.pop();
  assert.equal(evaluateComparison(manifest, evidence, incomplete, 'staging').visuallyMatched, false);
});

test('staging capture proofs bind the Resident, collection, version and distinct photos', () => {
  const previous = process.env.ANALYSIS_SIGNING_SECRET;
  process.env.ANALYSIS_SIGNING_SECRET = 'test-only';
  try {
    const owner = randomUUID();
    const collection = randomUUID();
    const signed = beginPhoto(owner, collection, 4);
    const imageBase64 = Buffer.from([255,216,255,...Array(30).fill(1),255,217]).toString('base64');
    const photo = { id: signed.captureId, proof: signed.token, imageBase64 };
    assert.equal(checkedPhotos([photo], owner, collection, 4, signed.captureId).length, 1);
    assert.throws(() => checkedPhotos([photo], randomUUID(), collection, 4, signed.captureId), /Retake/);
    assert.throws(() => checkedPhotos([photo], owner, collection, 5, signed.captureId), /Retake/);
    const duplicate = beginPhoto(owner, collection, 4);
    assert.throws(() => checkedPhotos([photo, { ...photo, id: duplicate.captureId, proof: duplicate.token }],
      owner, collection, 4, signed.captureId), /distinct/);
  } finally {
    if (previous == null) delete process.env.ANALYSIS_SIGNING_SECRET;
    else process.env.ANALYSIS_SIGNING_SECRET = previous;
  }
});
