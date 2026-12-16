const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

function response() {
  return {
    headers: {},
    statusCode: 200,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; }
  };
}

function freshHandler() {
  for (const dependency of ['../api/scan', '../server/resident']) {
    delete require.cache[require.resolve(dependency)];
  }
  return require('../api/scan');
}

const headers = { authorization: 'Bearer resident-token' };
function cameraFrame(label) {
  return Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.from(label.repeat(32)), Buffer.from([255, 217])]);
}

async function cameraInput(handler, additional) {
  const collectionId = crypto.randomUUID();
  const primary = response();
  await handler({ method: 'POST', headers, body: { action: 'begin_capture', collectionId } }, primary);
  assert.equal(primary.statusCode, 200);
  const { captureId, token: captureProof } = primary.body;
  const input = { collectionId, captureId, captureProof, mediaType: 'image/jpeg', imageBase64: cameraFrame('a').toString('base64') };
  if (additional) {
    const supplemental = response();
    await handler({ method: 'POST', headers, body: { action: 'begin_capture', collectionId, captureId, captureProof } }, supplemental);
    assert.equal(supplemental.statusCode, 200);
    assert.equal(supplemental.body.captureId, captureId);
    input.additionalCaptureProof = supplemental.body.token;
    input.additionalImageBase64 = cameraFrame('b').toString('base64');
  }
  return input;
}

test.beforeEach(() => {
  process.env.SUPABASE_URL = 'https://mxfpeayghriqoctjzqlz.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'sb_publishable_test';
  process.env.ANTHROPIC_API_KEY = 'anthropic-test';
  process.env.ANALYSIS_SIGNING_SECRET = 'analysis-test';
  process.env.SUPABASE_EXPECTED_PROJECT_REF = 'mxfpeayghriqoctjzqlz';
  delete process.env.VERCEL_ENV;
  process.env.VERCEL = '';
  delete process.env.SCANNER_VISION_PROVIDER;
  delete process.env.SCANNER_VISION_MODEL;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.WATCHTOWER_SECONDARY_REVIEW_ENABLED;
});

test('authenticated scan checks valuation without invoking database lifecycle mutations', async () => {
  const userId = crypto.randomUUID();
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: userId }) };
    if (String(url).includes('api.anthropic.com')) {
      return {
        ok: true,
        json: async () => ({
          content: [{
            type: 'text',
            text: JSON.stringify(({ recoverable_object: true, evidence_origin: 'camera_scene', acquisition_category: 'raw_metal', object_name: 'Copper wire', primary_material: 'Copper wire', secondary_materials: [], assembly_state: 'loose_material', recovery_pathway: 'material_recycling', confidence: 0.91 }))
          }]
        })
      };
    }
    if (String(url).endsWith('/rpc/resident_capture_approved_valuation')) return Response.json(null);
    throw new Error(`Unexpected request: ${url}`);
  };

  const handler = freshHandler();
  const input = await cameraInput(handler);
  const res = response();
  await handler({
    method: 'POST',
    headers: { authorization: 'Bearer resident-token' },
    body: input,
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.summary, 'Copper wire');
  assert.equal(res.body.resident_offer, null);
  assert.equal(res.body.can_add, false);
  assert.equal('resident_offer_low' in res.body, false);
  assert.equal('resident_offer_high' in res.body, false);
  assert.equal('estimated_value_high' in res.body, false);
  assert.equal(res.body.captureId, input.captureId);
  assert.ok(res.body.instant_estimate.amount_usd >= 1);
  assert.equal(res.body.instant_estimate.counts_toward_threshold, false);
  assert.equal(res.body.gamification.cash_bonus, false);
  assert.equal(res.body.scan_metadata.capture_id, input.captureId);
  assert.equal(res.body.scan_metadata.image_size_bytes, Buffer.from(input.imageBase64, 'base64').length);
  assert.equal(res.body.scan_metadata.provider, 'anthropic');
  assert.equal(res.body.scan_metadata.status, 'matched');
  assert.equal(res.body.scan_metadata.offer_amount_usd, res.body.instant_estimate.amount_usd);
  assert.equal(calls.filter(({ url }) => url.includes('api.anthropic.com')).length, 1);
  assert.equal(calls.filter(({ url }) => url.includes('/rpc/')).every(({ url }) => url.endsWith('/rpc/resident_capture_approved_valuation')), true);
  assert.ok(res.body.analysis_token);
});

test('configured OpenRouter vision returns discovery feedback and preserves reference estimates', async (context) => {
  context.mock.method(Date, 'now', () => Date.parse('2026-11-28T12:00:00Z'));
  const priorSourceApprovals = process.env.BUYER_PUBLIC_SOURCE_APPROVALS;
  const priorServiceKey = process.env.SUPABASE_SECRET_KEY;
  process.env.BUYER_PUBLIC_SOURCE_APPROVALS = '{"rockaway":"fixture"}';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
  context.after(() => {
    if (priorSourceApprovals === undefined) delete process.env.BUYER_PUBLIC_SOURCE_APPROVALS;
    else process.env.BUYER_PUBLIC_SOURCE_APPROVALS = priorSourceApprovals;
    if (priorServiceKey === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = priorServiceKey;
  });
  process.env.VERCEL_ENV = 'preview';
  process.env.SUPABASE_URL = 'https://mxfpeayghriqoctjzqlz.supabase.co';
  process.env.SUPABASE_EXPECTED_PROJECT_REF = 'mxfpeayghriqoctjzqlz';
  process.env.OPENROUTER_API_KEY = 'openrouter-test';
  process.env.SCANNER_VISION_PROVIDER = 'openrouter';
  let request;
  global.fetch = async (url, options = {}) => {
    if (String(url).includes('/auth/v1/user')) return Response.json({ id: 'resident' });
    if (String(url) === 'https://openrouter.ai/api/v1/chat/completions') {
      request = JSON.parse(options.body);
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
        recoverable_object: true, evidence_origin: 'camera_scene', acquisition_category: 'circuit_board',
        object_name: 'Circuit board', primary_material: 'Circuit board', secondary_materials: [],
        assembly_state: 'component', recovery_pathway: 'material_recycling', confidence: 0.9,
        coaching_tip: 'Keep the board dry and avoid bending its components.',
      }) } }], usage: { prompt_tokens: 20, completion_tokens: 30 } });
    }
    if (String(url).endsWith('/rpc/resident_capture_approved_valuation')) return Response.json(null);
    if (String(url).endsWith('/rpc/current_buyer_public_catalog')) return Response.json([{
      sourceId: 'rockaway', approval: 'fixture', effectiveOn: '2026-11-28', observedAt: new Date(Date.now()).toISOString(),
      rows: [{ key: 'board', grade: 'Fixture board', materialId: 'circuit_board', availability: 'published', lowPerLb: 6.5, highPerLb: 6.5 }],
    }]);
    throw new Error(`Unexpected request: ${url}`);
  };
  const handler = freshHandler();
  const input = await cameraInput(handler);
  const res = response();
  await handler({ method: 'POST', headers, body: input }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(request.model, 'openrouter/free');
  assert.equal(res.body.scan_metadata.provider, 'openrouter');
  assert.equal(res.body.scan_metadata.status, 'matched');
  assert.ok(res.body.instant_estimate.amount_usd >= 1);
  assert.equal(res.body.instant_estimate.counts_toward_threshold, false);
  assert.equal(res.body.valuationOptions?.estimateAvailable, true);
  assert.equal(res.body.resident_offer, null);
  assert.equal(res.body.coaching_tip, 'Keep the board dry and avoid bending its components.');
});

test('provider failures return a deterministic discovery floor with fallback metadata', async () => {
  process.env.VERCEL_ENV = 'preview';
  process.env.SUPABASE_URL = 'https://mxfpeayghriqoctjzqlz.supabase.co';
  process.env.SUPABASE_EXPECTED_PROJECT_REF = 'mxfpeayghriqoctjzqlz';
  process.env.OPENROUTER_API_KEY = 'openrouter-test';
  process.env.SCANNER_VISION_PROVIDER = 'openrouter';
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return Response.json({ id: 'resident' });
    if (String(url) === 'https://openrouter.ai/api/v1/chat/completions') {
      return Response.json({ error: { message: 'provider unavailable' } }, { status: 503 });
    }
    if (String(url).endsWith('/rpc/resident_capture_approved_valuation')) return Response.json(null);
    throw new Error(`Unexpected request: ${url}`);
  };
  const handler = freshHandler();
  const input = await cameraInput(handler);
  const res = response();
  await handler({ method: 'POST', headers, body: input }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.instant_estimate.amount_usd, 1);
  assert.equal(res.body.instant_estimate.rule, 'discovery_floor_v1');
  assert.equal(res.body.scan_metadata.status, 'deterministic_fallback');
  assert.equal(res.body.scan_metadata.offer_amount_usd, 1);
  assert.equal(res.body.can_add_unvalued, false);
});

test('analysis token is encrypted and does not expose gross material estimates', async () => {
  process.env.ANALYSIS_SIGNING_SECRET = 'analysis-test';
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: 'resident' }) };
    return {
      ok: true,
      json: async () => ({ content: [{ type: 'text', text: JSON.stringify(({ recoverable_object: true, evidence_origin: 'camera_scene', acquisition_category: 'raw_metal', object_name: 'Copper wire', primary_material: 'Copper wire', secondary_materials: [], assembly_state: 'loose_material', recovery_pathway: 'material_recycling', confidence: 0.91 })) }] }),
    };
  };
  const res = response();
  const handler = freshHandler();
  await handler({
    method: 'POST',
    headers: { authorization: 'Bearer test-token' },
    body: await cameraInput(handler),
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.resident_offer, null);
  assert.equal(res.body.can_add, false);
  assert.equal('resident_offer_low' in res.body, false);
  assert.equal('resident_offer_high' in res.body, false);
  assert.equal(JSON.stringify(res.body).includes('estimatedValueHigh'), false);
  assert.equal('estimated_value_high' in res.body, false);
});

test('uncertain capture queues the same hash-bound evidence automatically on staging', async () => {
  process.env.SUPABASE_URL = 'https://mxfpeayghriqoctjzqlz.supabase.co';
  process.env.SUPABASE_EXPECTED_PROJECT_REF = 'mxfpeayghriqoctjzqlz';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test';
  process.env.WATCHTOWER_SECONDARY_REVIEW_ENABLED = 'true';
  const owner = crypto.randomUUID();
  function reply(body) { return { ok: true, json: async () => body }; }
  let queued;
  let uploaded;
  global.fetch = async (value, options = {}) => {
    const url = String(value);
    if (url.includes('/auth/v1/user')) return reply({ id: owner });
    if (url.includes('api.anthropic.com')) return reply({ content: [{ type: 'text',
      text: JSON.stringify({ recoverable_object: true, evidence_origin: 'camera_scene', acquisition_category: 'raw_metal',
        object_name: 'Copper wire', primary_material: 'Copper wire', secondary_materials: [], assembly_state: 'loose_material',
        recovery_pathway: 'material_recycling', confidence: 0.5, handling_observation: 'no_visible_hold' }) }] });
    if (url.endsWith('resident_collection_release_projection')) return reply({});
    if (url.includes('/object/collection-evidence/')) {
      uploaded = new URL(url).pathname;
      return reply({});
    }
    if (url.endsWith('resident_queue_secondary_review')) {
      queued = JSON.parse(options.body);
      return reply(queued.p_receipt.captureId);
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  const handler = freshHandler();
  const body = await cameraInput(handler);
  const res = response();
  await handler({ method: 'POST', headers, body }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.reviewId, body.captureId);
  assert.equal(queued.p_resident, owner);
  assert.equal(queued.p_collection, body.collectionId);
  assert.ok(queued.p_reasons.includes('uncertain_identity'));
  assert.equal(queued.p_receipt.imageSha256, crypto.createHash('sha256').update(cameraFrame('a')).digest('hex'));
  assert.ok(uploaded.endsWith(`/${owner}/${body.collectionId}/review/${queued.p_receipt.imageSha256}.jpg`));
  assert.equal(res.body.resident_offer, null);
});

test('identifies an intact laptop and sends supplemental evidence under one capture', async () => {
  let providerPayload;
  global.fetch = async (url, options) => {
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: 'resident' }) };
    if (String(url).endsWith('/rpc/resident_capture_approved_valuation')) return Response.json(null);
    providerPayload = JSON.parse(options.body);
    return { ok: true, json: async () => ({ content: [{ type: 'text', text: JSON.stringify({
      recoverable_object: true, evidence_origin: 'camera_scene', acquisition_category: 'electronics', object_name: 'Laptop', assembly_state: 'complete_product',
      manufacturer: null, model_number: null, confidence: 0.92, recovery_pathway: 'reuse',
      recovery_alternatives: ['refurbishment', 'replacement_parts'], additional_evidence: ['manufacturer_label'],
      primary_material: 'Aluminum', secondary_materials: ['HDPE'], estimated_value_high: 999,
    }) }] }) };
  };
  const res = response();
  const handler = freshHandler();
  await handler({ method: 'POST', headers, body: await cameraInput(handler, true) }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.identification.objectName, 'Laptop');
  assert.equal(res.body.identification.manufacturer, null);
  assert.equal(res.body.identification.recoveryPathway, undefined);
  assert.deepEqual(res.body.identification.evidenceRequired, ['manufacturer_label']);
  assert.equal(res.body.resident_offer, null);
  assert.equal(providerPayload.messages[0].content.filter((block) => block.type === 'image').length, 2);
  const bound = require('../server/resident').verifyAnalysis(res.body.analysis_token);
  assert.equal(bound.additionalImageSha256, crypto.createHash('sha256').update(cameraFrame('b')).digest('hex'));
  assert.equal(bound.estimatedValueHigh, undefined);
});

test('rejects unauthenticated scans before calling the analysis provider', async () => {
  let providerCalled = false;
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return { ok: false, json: async () => ({}) };
    providerCalled = true;
    throw new Error('Provider must not be called.');
  };
  const res = response();
  await freshHandler()({ method: 'POST', headers: {}, body: {} }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error.code, 'unauthorized');
  assert.equal(providerCalled, false);
});

test('requires a current camera challenge for the same Resident, collection and view', async () => {
  let userId = 'resident';
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: userId }) };
    throw new Error('An unverified capture must not reach the provider.');
  };
  const handler = freshHandler();
  const first = await cameraInput(handler, true);
  const different = await cameraInput(handler, true);
  const expired = require('../server/resident').verifyAnalysis(first.captureProof);
  const expiredProof = require('../server/resident').signAnalysis({ ...expired, expiresAt: 1 });
  for (const changes of [
    { captureProof: undefined },
    { captureProof: expiredProof },
    { collectionId: different.collectionId },
    { captureId: different.captureId },
    { additionalCaptureProof: first.captureProof },
    { additionalCaptureProof: different.additionalCaptureProof },
  ]) {
    const res = response();
    await handler({ method: 'POST', headers, body: { ...first, ...changes } }, res);
    assert.equal(res.statusCode, 422);
    assert.equal(res.body.error.code, 'capture_proof_required');
  }
  userId = 'other-resident';
  const res = response();
  await handler({ method: 'POST', headers, body: first }, res);
  assert.equal(res.body.error.code, 'capture_proof_required');
});

test('screen and generated images are rejected, and general goods cannot be saved', async () => {
  let result;
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: 'resident' }) };
    return { ok: true, json: async () => ({ content: [{ type: 'text', text: JSON.stringify(result) }] }) };
  };
  const handler = freshHandler();
  for (const evidenceOrigin of ['screen_or_print', 'generated_or_manipulated', 'uncertain']) {
    result = { recoverable_object: true, object_name: 'Laptop', evidence_origin: evidenceOrigin, acquisition_category: 'electronics',
      assembly_state: 'complete_product', recovery_pathway: 'reuse', confidence: 0.96 };
    const res = response();
    await handler({ method: 'POST', headers, body: await cameraInput(handler) }, res);
    assert.equal(res.statusCode, 422);
    assert.equal(res.body.error.code, 'capture_scene_required');
    assert.equal(res.body.provisional_identification.objectName, 'Laptop');
    assert.equal(res.body.provisional_identification.evidenceOrigin, evidenceOrigin);
    assert.equal(res.body.analysis_token, undefined);
  }
  result = { ...result, evidence_origin: 'camera_scene', object_name: 'Screwdriver', acquisition_category: 'general_goods', primary_material: 'steel' };
  const res = response();
  await handler({ method: 'POST', headers, body: await cameraInput(handler) }, res);
  assert.equal(res.body.summary, 'Screwdriver');
  assert.equal(res.body.acquisition.status, 'outside_scope');
  assert.equal(res.body.can_add_unvalued, false);
  assert.equal(res.body.analysis_token, null);
});

test('a torque wrench photo cannot supply functionality, calibration or resale-readiness claims', async () => {
  const { parseIdentification } = require('../server/asset-identification');
  const asset = parseIdentification({
    recoverable_object: true, object_name: 'Torque wrench', evidence_origin: 'camera_scene',
    acquisition_category: 'industrial_component', assembly_state: 'complete_product', confidence: 0.9,
    visible_condition: 'Working and calibrated', completeness: 'Confirmed complete and functional',
    model_number: 'Resale-ready', recovery_pathway: 'direct_resale', recovery_reason: 'Operation tested and confirmed',
  });
  assert.equal(asset.objectName, 'Torque wrench');
  assert.equal(asset.visibleCondition, null);
  assert.equal(asset.completeness, null);
  assert.equal(asset.modelNumber, null);
  assert.equal(asset.acquisition.status, 'review_required');
  assert.equal(asset.recoveryReason, 'Consider resale after inspection and independent testing.');
});

test('the indicative estimate is signed as inventory metadata and cannot become an approved offer', async (context) => {
  context.mock.method(Date, 'now', () => Date.parse('2026-11-28T12:00:00Z'));
  process.env.BUYER_PUBLIC_SOURCE_APPROVALS = '{"rockaway":"fixture"}';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service';
  context.after(() => { delete process.env.BUYER_PUBLIC_SOURCE_APPROVALS; });
  const { referenceRates } = require('../server/buyer-catalog-service');
  const reference = [{ sourceId: 'rockaway', approval: 'fixture', effectiveOn: '2026-11-28', observedAt: new Date(Date.now()).toISOString(),
    rows: [{ key: 'board', grade: 'Fixture board', materialId: 'circuit_board', availability: 'published', lowPerLb: 6.5, highPerLb: 6.5 }] }];
  const { signAnalysis, verifyAnalysis } = require('../server/resident');
  const captureId = crypto.randomUUID();
  const collectionId = crypto.randomUUID();
  const analysisToken = signAnalysis({
    kind: 'resident_asset_analysis_v1', captureProtocol: 'resident_camera_v1', residentUserId: 'resident',
    captureId, collectionId, expiresAt: Date.now() + 60000, valuationStatus: 'unavailable',
    identification: { acquisition: { inventoryAllowed: true }, acquisitionCategory: 'circuit_board' },
  });
  let trustedReaderCalls = 0;
  let reviewedInput;
  global.fetch = async (url) => {
    if (String(url).endsWith('/auth/v1/user')) return Response.json({ id: 'resident' });
    if (String(url).endsWith('/rpc/current_buyer_public_catalog')) return Response.json(reference);
    assert.match(String(url), /\/rpc\/resident_capture_approved_valuation$/);
    trustedReaderCalls += 1;
    return reviewedInput ? Response.json(reviewedInput) : Response.json({ code: 'PGRST202' }, { status: 404 });
  };
  const handler = freshHandler();
  const res = response();
  const input = { action: 'estimate', collectionId, captureId, analysisToken, gradeId: referenceRates(reference)[0].id,
    weightBasis: 'resident_estimate', weightLowLb: 2, weightHighLb: 4, nonPayablePercent: 20,
    recoveryCostUsd: 2, buyerRate: 1000, approved: true, estimatedValueHigh: 500 };
  await handler({ method: 'POST', headers, body: input }, res);
  assert.equal(res.statusCode, 200);
  assert.doesNotMatch(JSON.stringify(res.body.valuation), /grossLowUsd|grossHighUsd|pricePerLb|companyContributionLowUsd|sourceName/);
  assert.equal(res.body.valuation.residentLowUsd, 3.12);
  assert.equal(res.body.valuation.residentHighUsd, 6.24);
  assert.equal(res.body.valuation.countsTowardThreshold, false);
  const receipt = verifyAnalysis(res.body.analysis_token);
  assert.equal(receipt.valuationStatus, 'unavailable');
  assert.equal(receipt.estimatedValueHigh, undefined);
  assert.deepEqual(receipt.identification.indicativeValuation, res.body.valuation);
  assert.equal(trustedReaderCalls, 0);
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service';
  const blocked = response();
  await handler({ method: 'POST', headers, body: { ...input, action: 'approved_offer', analysisToken: res.body.analysis_token } }, blocked);
  assert.equal(blocked.body.error.code, 'approved_offer_unavailable');
  assert.equal(trustedReaderCalls, 1);
  const expiresAt = new Date(Date.now() + 30000).toISOString();
  reviewedInput = {
    id: 'reviewed-fixture', approved_by: 'operator', expires_at: expiresAt,
    buyer_rate: { sourceType: 'confirmed_buyer_quote', materialId: 'circuit_board', tradeGrade: 'Reviewed grade',
      buyerId: 'fixture', buyerName: 'Fixture buyer', verifiedBy: 'operator', rateId: 'rate', evidenceReference: 'confirmed fixture',
      verified: true, active: true, currency: 'USD', unit: 'lb', pricePerLb: 5, minWeightLb: 0, maxWeightLb: 100,
      effectiveAt: new Date(Date.now() - 1000).toISOString(), expiresAt },
    measurement: { weightBasis: 'verified_scale', weightLb: 40, nonPayablePercent: 25, evidenceReference: 'scale fixture',
      tradeGrade: 'Reviewed grade', verifiedBy: 'operator', safetyConfirmed: true, hazardDetected: false, preparationRequired: false,
      specialistConfirmed: true },
    recovery_costs: { evidenceReference: 'cost worksheet fixture', processingCostCents: 300, transportCostCents: 400,
      additionalCostCents: 100, minimumContributionCents: 500 },
  };
  const approved = response();
  await handler({ method: 'POST', headers, body: { ...input, action: 'approved_offer', analysisToken: res.body.analysis_token } }, approved);
  assert.equal(approved.statusCode, 200);
  assert.equal(approved.body.resident_offer, 45);
  assert.equal(approved.body.valuation.countsTowardThreshold, true);
  assert.doesNotMatch(JSON.stringify(approved.body.valuation), /grossHighUsd|pricePerLb|recoveryCostUsd|sourceName/);
  const priced = verifyAnalysis(approved.body.analysis_token);
  assert.equal(priced.valuationStatus, 'approved');
  assert.equal(priced.estimatedValueHigh, 150);
  assert.equal(priced.expiresAt, Date.parse(expiresAt));
});

test('rejects invalid IDs, unsupported media, malformed base64, and oversized photos', async () => {
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: 'resident' }) };
    throw new Error('Invalid images must not reach the provider.');
  };
  const handler = freshHandler();
  const valid = await cameraInput(handler);
  const cases = [
    { ...valid, captureId: 'not-a-uuid' },
    { ...valid, mediaType: 'text/plain' },
    { ...valid, imageBase64: 'YWJj' },
    { ...valid, imageBase64: 'not base64' },
    { ...valid, imageBase64: 'A'.repeat(4 * 1024 * 1024 + 4) }
  ];
  for (const body of cases) {
    const res = response();
    await handler({ method: 'POST', headers: { authorization: 'Bearer resident-token' }, body }, res);
    assert.equal(res.statusCode, body.imageBase64.length > 4_000_000 ? 413 : 422);
  }
});

test('rejects incomplete or malformed model output instead of returning success-shaped data', async () => {
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: 'resident' }) };
    return { ok: true, json: async () => ({ content: [{ type: 'text', text: '{"summary":"missing values"}' }] }) };
  };
  const res = response();
  const handler = freshHandler();
  await handler({
    method: 'POST',
    headers: { authorization: 'Bearer resident-token' },
    body: await cameraInput(handler),
  }, res);
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.error.code, 'invalid_analysis');
});

test('rejects non-material images without issuing an analysis token', async () => {
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: 'resident' }) };
    return {
      ok: true,
      json: async () => ({ content: [{ type: 'text', text: JSON.stringify({ recoverable_object: false, evidence_origin: 'camera_scene', acquisition_category: 'uncertain', confidence: 1, assembly_state: 'unknown', recovery_pathway: 'specialist_review' }) }] }),
    };
  };
  const res = response();
  const handler = freshHandler();
  await handler({
    method: 'POST',
    headers: { authorization: 'Bearer resident-token' },
    body: await cameraInput(handler),
  }, res);
  assert.equal(res.statusCode, 422);
  assert.equal(res.body.error.code, 'non_material_image');
  assert.equal('analysis_token' in res.body, false);
});

test('rejects unsupported methods with an Allow header', async () => {
  const res = response();
  await freshHandler()({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, 'POST, OPTIONS');
});

test('capture automatically returns a confirmed offer from hash-bound verified inputs', async (context) => {
  const owner = crypto.randomUUID();
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service';
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  const approval = {
    id: crypto.randomUUID(), approved_by: 'operator', expires_at: expiresAt,
    buyer_rate: { sourceType: 'confirmed_buyer_quote', materialId: 'aluminum_ubc', tradeGrade: 'UBC',
      buyerId: 'fixture', buyerName: 'Fixture buyer', verifiedBy: 'operator', rateId: 'rate', evidenceReference: 'fixture quote',
      verified: true, active: true, currency: 'USD', unit: 'lb', pricePerLb: 2, minWeightLb: 0, maxWeightLb: 200,
      effectiveAt: new Date(Date.now() - 1000).toISOString(), expiresAt },
    measurement: { weightBasis: 'verified_scale', weightLb: 100, nonPayablePercent: 25, evidenceReference: 'fixture scale',
      tradeGrade: 'UBC', verifiedBy: 'operator', safetyConfirmed: true, hazardDetected: false, preparationRequired: false },
    recovery_costs: { evidenceReference: 'fixture costs', processingCostCents: 100, transportCostCents: 100,
      additionalCostCents: 0, minimumContributionCents: 100 }
  };
  let binding;
  global.fetch = async (url, options) => {
    if (String(url).endsWith('/auth/v1/user')) return Response.json({ id: owner });
    if (String(url).endsWith('/rpc/resident_capture_approved_valuation')) {
      binding = JSON.parse(options.body);
      return Response.json(approval);
    }
    if (String(url).includes('api.anthropic.com')) return Response.json({content:[{type:'text',text:JSON.stringify({
      recoverable_object:true,evidence_origin:'camera_scene',acquisition_category:'raw_metal',object_name:'Aluminum cans',
      primary_material:'Aluminum cans',secondary_materials:[],assembly_state:'loose_material',
      recovery_pathway:'material_recycling',confidence:0.95
    })}]});
    throw new Error('Unexpected request: '+url);
  };
  const handler = freshHandler();
  const input = await cameraInput(handler);
  const res = response();
  await handler({method:'POST',headers,body:input},res);
  assert.equal(res.statusCode,200);
  assert.equal(res.body.can_add,true);
  assert.equal(res.body.can_add_unvalued,false);
  assert.equal(res.body.resident_offer,45);
  assert.equal(res.body.valuation.countsTowardThreshold,true);
  assert.equal(binding.p_resident_user_id,owner);
  assert.equal(binding.p_capture_id,input.captureId);
  assert.equal(binding.p_collection_id,input.collectionId);
  assert.equal(binding.p_image_hash,crypto.createHash('sha256').update(cameraFrame('a')).digest('hex'));
  const receipt = require('../server/resident').verifyAnalysis(res.body.analysis_token);
  assert.equal(receipt.approvedAcquisition.approvalId,approval.id);
  assert.equal(receipt.estimatedValueHigh,150);
  assert.equal(receipt.valuationStatus,'approved');
  assert.doesNotMatch(JSON.stringify(res.body.valuation),/pricePerLb|sourceName|grossHighUsd/);
});
