'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { commercialEvidence, decideReview, reviewReasons, runOneReview, validateEvidenceScope } = require('../server/secondary-review');
const { selectReviewProvider, verifyReviewProvider } = require('../server/secondary-review-provider');
const { schema } = require('../server/asset-identification');
const { evaluateComparison } = require('../server/evidence-comparison');
const { beginPhoto, checkedPhotos } = require('../server/staging-verification');

const copper = { evidenceOrigin: 'camera_scene', confidence: 0.9, recoverableObject: true, pricingMaterialId: 'copper',
  acquisitionCategory: 'raw_metal', evidenceRequired: [], acquisition: { inventoryAllowed: true } };

test('commercial evidence keeps marketplace observations separate and refuses an unsupported valuation', () => {
  const review = commercialEvidence(copper, [], null);
  assert.equal(review.state, 'insufficient_evidence');
  assert.equal(review.valuationConfidence, 'insufficient');
  assert.deepEqual(review.askingPrices, { state: 'source_unavailable', records: [] });
  assert.deepEqual(review.completedSales, { state: 'source_unavailable', records: [] });
  assert.deepEqual(review.buyerQuotes, []);
  assert.equal(review.disposition.readiness, 'NEEDS_REVIEW');
  assert.equal(Object.hasOwn(review, 'estimatedValue'), false);
});

test('worker refuses another Resident or a noncanonical supplemental object path', () => {
  const resident = randomUUID();
  const collection = randomUUID();
  const capture = randomUUID();
  const analysis = randomUUID();
  const work = { resident_id: resident, collection_id: collection, capture_id: capture, primary_receipt: {
    residentUserId: resident, collectionId: collection, captureId: capture, analysisId: analysis,
    captureProtocol: 'resident_camera_v1', mediaType: 'image/jpeg', additionalImageSha256: 'b'.repeat(64),
    additionalEvidenceObjectPath: `${resident}/${collection}/${capture}/${analysis}-additional.jpg`,
  } };
  assert.doesNotThrow(() => validateEvidenceScope(work));
  assert.throws(() => validateEvidenceScope({ ...work, resident_id: randomUUID() }), /claimed capture/);
  assert.throws(() => validateEvidenceScope({ ...work, primary_receipt: { ...work.primary_receipt,
    additionalEvidenceObjectPath: 'other/collection/review/photo.jpg' } }), /canonical capture/);
});

const anthropicModel = 'claude-haiku-4-5-20251001';
const geminiModel = 'gemini-3.5-flash-lite';
const geminiModelUrl = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}`;
const syntheticCapture = 'd5fbe004-30aa-41ae-9df8-73c1c8a9421b';
const syntheticImage = readFileSync(join(__dirname, 'fixtures', 'secondary-review-synthetic.jpg'));

function reviewWorkerFixture(t, { attempts = 1, claimReply, downloadReply, providerReply, finishReply,
  provider, receiptOverrides, envOverrides } = {}) {
  const config = {
    WATCHTOWER_SECONDARY_REVIEW_ENABLED: 'true', SUPABASE_URL: 'https://mxfpeayghriqoctjzqlz.supabase.co',
    SUPABASE_EXPECTED_PROJECT_REF: 'mxfpeayghriqoctjzqlz', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    SUPABASE_SECRET_KEY: 'sb_secret_fixture', ANTHROPIC_API_KEY: 'fixture', VERCEL_ENV: 'preview',
    BUYER_PUBLIC_SOURCE_APPROVALS: '{}', ANTHROPIC_VISION_MODEL: anthropicModel,
    WATCHTOWER_SECONDARY_REVIEW_PROVIDER: provider ?? 'anthropic', WATCHTOWER_GEMINI_FREE_TIER_CONFIRMED: 'true',
    GEMINI_API_KEY: 'gemini-fixture-secret', ...envOverrides,
  };
  const previous = Object.fromEntries(Object.keys(config).map((key) => [key, process.env[key]]));
  Object.assign(process.env, config);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const [resident, collection, analysis, revision, lease] = Array.from({ length: 5 }, () => randomUUID());
  const capture = provider === 'gemini' ? syntheticCapture : randomUUID();
  const photos = provider === 'gemini' ? [syntheticImage]
    : [Buffer.from('primary camera frame'), Buffer.from('supplemental label frame')];
  const hashes = photos.map((bytes) => createHash('sha256').update(bytes).digest('hex'));
  const supplemental = `${resident}/${collection}/${capture}/${analysis}-additional.jpg`;
  const work = { resident_id: resident, collection_id: collection, capture_id: capture, attempts, lease_id: lease,
    reason_codes: ['valuation_pending'],
    evidence_revision: revision, primary_receipt: {
      residentUserId: resident, collectionId: collection, captureId: capture, analysisId: analysis,
      captureProtocol: 'resident_camera_v1', mediaType: 'image/jpeg', imageSha256: hashes[0], additionalImageSha256: hashes[1],
      additionalEvidenceObjectPath: hashes[1] ? supplemental : undefined,
      identification: { acquisitionCategory: 'electronics', objectName: 'Component' }, ...receiptOverrides,
    } };
  let finish;
  const calls = t.mock.method(global, 'fetch', async (url, options) => {
    if (url.endsWith('/rpc/resident_claim_secondary_review_target')) {
      assert.deepEqual(JSON.parse(options.body), { p_capture: capture });
      return claimReply ? claimReply(work) : Response.json(work);
    }
    if (url.includes('/object/sign/collection-evidence/')) {
      const index = Number(url.endsWith(supplemental));
      return Response.json({ signedURL: `/object/sign/fixture/${index}` });
    }
    if (url.includes('/object/sign/fixture/')) return downloadReply ? downloadReply() : new Response(photos[Number(url.at(-1))]);
    if (url === `${geminiModelUrl}:generateContent`) {
      assert.equal(options.method, 'POST');
      assert.equal(options.headers['x-goog-api-key'], 'gemini-fixture-secret');
      assert.equal(Object.hasOwn(options.headers, 'x-api-key'), false);
      const body = JSON.parse(options.body);
      assert.deepEqual(Object.keys(body).sort(), ['contents', 'generationConfig', 'systemInstruction']);
      assert.deepEqual(body.generationConfig, {
        candidateCount: 1, maxOutputTokens: 1400, responseMimeType: 'application/json', responseJsonSchema: schema,
      });
      assert.equal(body.contents.length, 1);
      const [image, request, ...rest] = body.contents[0].parts;
      assert.deepEqual(image, { inlineData: { mimeType: 'image/jpeg', data: syntheticImage.toString('base64') } });
      assert.deepEqual(request, { text: 'Review the original asset evidence and any requested follow-up.' });
      assert.equal(rest.length, 0);
      for (const privateValue of [resident, collection, capture, analysis, revision, lease, hashes[0]]) {
        assert.ok(!options.body.includes(privateValue));
      }
      return providerReply ? providerReply() : geminiReply();
    }
    if (url === 'https://api.anthropic.com/v1/messages') {
      const sent = JSON.parse(options.body).messages[0].content.filter((item) => item.type === 'image');
      assert.deepEqual(sent.map((item) => item.source.data), photos.map((bytes) => bytes.toString('base64')));
      if (providerReply) return providerReply();
      return Response.json({ usage: { input_tokens: 2500, output_tokens: 650 }, content: [{ type: 'text', text: JSON.stringify({
        recoverable_object: true, evidence_origin: 'camera_scene', acquisition_category: 'electronics',
        object_name: 'Optical drive', product_category: 'Optical drive', primary_material: 'Mixed electronics',
        assembly_state: 'component', secondary_materials: [], confidence: 0.95,
        recovery_pathway: 'reuse', handling_observation: 'no_visible_hold',
      }) }] }, { headers: { 'request-id': 'req_success' } });
    }
    if (url.endsWith('/rpc/resident_finish_secondary_review')) {
      finish = JSON.parse(options.body);
      return finishReply ? finishReply() : Response.json(true);
    }
    throw new Error('Unexpected worker request.');
  });
  return { capture, revision, lease, calls, get finish() { return finish; } };
}

test('secondary review does not default to Anthropic with a stale key', () => {
  assert.throws(() => selectReviewProvider('unassigned-capture', { ANTHROPIC_API_KEY: 'stale-key' }),
    (error) => error.diagnostic.category === 'worker_configuration' && error.diagnostic.phase === 'configuration');
});

test('one controlled worker run claims its target, reads both bound photos and records a pending valuation', async (t) => {
  const worker = reviewWorkerFixture(t);
  const { capture, calls, lease, revision } = worker;
  assert.deepEqual(await runOneReview({ captureId: capture }), {
    claimed: true, captureId: capture, attempt: 1, applied: true,
    providerDecision: 'complete', commercialState: 'insufficient_evidence',
    provider: { name: 'anthropic', model: anthropicModel, httpStatus: 200, requestId: 'req_success' },
    usage: { inputTokens: 2500, outputTokens: 650 }, estimatedCostUsd: 0.00575,
  });
  const { finish } = worker;
  assert.equal(calls.mock.calls.filter(({ arguments: [url] }) => url.endsWith('/rpc/resident_claim_secondary_review_target')).length, 1);
  assert.equal(finish.p_lease, lease);
  assert.equal(finish.p_result.evidenceRevision, revision);
  assert.equal(finish.p_result.residentOutcome, 'valuation_pending');
  assert.equal(finish.p_result.commercial.completedSales.records.length, 0);
  assert.equal(finish.p_result.provider.requestId, 'req_success');
  assert.equal(finish.p_result.estimatedCostUsd, 0.00575);
});

const providerErrors = [
  [401, {}, 'provider_authentication', false],
  [403, { message: 'You do not have access to the model.' }, 'model_availability', false],
  [404, {}, 'model_availability', false],
  [402, {}, 'provider_billing', false],
  [400, { message: 'Your credit balance is too low.' }, 'provider_billing', false],
  [429, { details: { error_code: 'enforced_spend_limit_reached' } }, 'provider_billing', false],
  [429, {}, 'rate_limit', true],
  [400, {}, 'invalid_payload', false],
  [400, { message: 'Invalid base64 image data.' }, 'image_processing', false],
  [529, {}, 'provider_unavailable', true],
];

for (const [status, error, category, retryable] of providerErrors) {
  test(`worker classifies Anthropic HTTP ${status} as ${category} and redacts provider errors`, async (t) => {
    const worker = reviewWorkerFixture(t, { providerReply: () => Response.json({
      error: { message: 'private provider detail', ...error }, request_id: 'req_fixture',
    }, { status, headers: { 'request-id': 'invalid header secret' } }) });
    const review = await runOneReview({ captureId: worker.capture });
    assert.equal(review.applied, true);
    assert.equal(review.providerDecision, retryable ? 'retry_requested' : 'exception');
    assert.deepEqual(review.failure, { category, phase: 'provider_response', retryable, httpStatus: status });
    assert.deepEqual(review.provider, { name: 'anthropic', model: anthropicModel, httpStatus: status, requestId: 'req_fixture' });
    assert.equal(worker.finish.p_lease, worker.lease);
    assert.equal(worker.finish.p_retry, retryable);
    assert.deepEqual(worker.finish.p_result.failure, review.failure);
    assert.doesNotMatch(JSON.stringify([review, worker.finish]), /private provider detail|invalid header secret|Your credit|Invalid base64 image data/);
  });
}

test('retryable network failure stops after the third claim and leaves a private exception', async (t) => {
  const worker = reviewWorkerFixture(t, { attempts: 3, providerReply: () => { throw new TypeError('private network detail'); } });
  const review = await runOneReview({ captureId: worker.capture });
  assert.deepEqual(review.failure, { category: 'network', phase: 'provider_request', retryable: true });
  assert.equal(review.providerDecision, 'exception');
  assert.equal(worker.finish.p_retry, false);
  assert.doesNotMatch(JSON.stringify(review), /private network detail/);
});

test('a provider retry veto prevents requeue even for an overload', async (t) => {
  const worker = reviewWorkerFixture(t, { providerReply: () => Response.json({}, {
    status: 529, headers: { 'x-should-retry': 'false' },
  }) });
  const review = await runOneReview({ captureId: worker.capture });
  assert.equal(review.failure.retryable, false);
  assert.equal(worker.finish.p_retry, false);
});

test('invalid model output keeps billable usage without requeuing or logging the response', async (t) => {
  const worker = reviewWorkerFixture(t, { providerReply: () => Response.json({
    usage: { input_tokens: 400, output_tokens: 100, cache_read_input_tokens: 100 },
    content: [{ type: 'text', text: 'private malformed output' }],
  }, { headers: { 'request-id': 'req_invalid' } }) });
  const review = await runOneReview({ captureId: worker.capture });
  assert.deepEqual(review.failure, { category: 'response_parsing', phase: 'provider_response', retryable: false, httpStatus: 200 });
  assert.deepEqual(review.provider, { name: 'anthropic', model: anthropicModel, httpStatus: 200, requestId: 'req_invalid' });
  assert.deepEqual(review.usage, { inputTokens: 400, outputTokens: 100, cacheReadInputTokens: 100 });
  assert.equal(review.estimatedCostUsd, 0.00091);
  assert.equal(worker.finish.p_retry, false);
  assert.doesNotMatch(JSON.stringify([review, worker.finish]), /private malformed output/);
});

test('an evidence hash mismatch stops before Anthropic and goes to manual review', async (t) => {
  const worker = reviewWorkerFixture(t, { downloadReply: () => new Response('wrong photo') });
  const review = await runOneReview({ captureId: worker.capture });
  assert.deepEqual(review.failure, { category: 'image_processing', phase: 'evidence_read', retryable: false });
  assert.equal(worker.finish.p_retry, false);
  assert.ok(!worker.calls.mock.calls.some(({ arguments: [url] }) => url.includes('api.anthropic.com')));
});

test('a failed decision write still reports provider usage and never issues a second finish', async (t) => {
  const worker = reviewWorkerFixture(t, { finishReply: () => Response.json({
    code: '42501', message: 'private database detail',
  }, { status: 403 }) });
  const review = await runOneReview({ captureId: worker.capture });
  assert.equal(review.applied, null);
  assert.deepEqual(review.persistenceFailure, { category: 'database_persistence', phase: 'finish', retryable: false, httpStatus: 403 });
  assert.equal(review.provider.requestId, 'req_success');
  assert.equal(review.estimatedCostUsd, 0.00575);
  assert.equal(worker.calls.mock.calls.filter(({ arguments: [url] }) => url.endsWith('/rpc/resident_finish_secondary_review')).length, 1);
  assert.doesNotMatch(JSON.stringify(review), /private database detail/);
});

test('a stale lease is reported without retry or a replacement write', async (t) => {
  const worker = reviewWorkerFixture(t, { finishReply: () => Response.json(false) });
  const review = await runOneReview({ captureId: worker.capture });
  assert.equal(review.applied, false);
  assert.deepEqual(review.persistenceFailure, { category: 'lease_rejected', phase: 'finish', retryable: false });
  assert.equal(worker.calls.mock.calls.filter(({ arguments: [url] }) => url.endsWith('/rpc/resident_finish_secondary_review')).length, 1);
});

test('a claim error reports persistence failure without reading evidence or calling Anthropic', async (t) => {
  const worker = reviewWorkerFixture(t, { claimReply: () => Response.json({ message: 'private detail' }, { status: 503 }) });
  const review = await runOneReview({ captureId: worker.capture });
  assert.equal(review.claimed, null);
  assert.equal(review.providerDecision, 'not_run');
  assert.deepEqual(review.failure, { category: 'database_persistence', phase: 'claim', retryable: true, httpStatus: 503 });
  assert.equal(worker.calls.mock.callCount(), 1);
});

function geminiReply({ finishReason = 'STOP', fields = {}, evidenceOrigin = 'camera_scene' } = {}) {
  return Response.json({
    responseId: 'gemini_fixture-01', usageMetadata: { promptTokenCount: 701, candidatesTokenCount: 179, thoughtsTokenCount: 20, totalTokenCount: 900 },
    candidates: [{ finishReason, content: { parts: [{ thought: true, text: 'Unpublished reasoning' }, { text: JSON.stringify({
      recoverable_object: true, evidence_origin: evidenceOrigin, acquisition_category: 'electronics', object_name: 'Heat sink',
      manufacturer: null, model_number: 'WT-SYNTH-001', product_category: 'Cooling component', assembly_state: 'component',
      primary_material: 'Aluminum', secondary_materials: [], visible_condition: 'uncertain', completeness: 'uncertain',
      confidence: 0.95, handling_observation: 'none_visible', additional_evidence: [],
      recovery_pathway: 'reuse', recovery_alternatives: ['material_recycling'], ...fields,
    }) }] } }],
  });
}

test('Gemini sends one approved synthetic JPEG and records the review under the existing revision and lease', async (t) => {
  let claims = 0;
  const worker = reviewWorkerFixture(t, { provider: 'gemini',
    claimReply: (work) => Response.json(++claims === 1 ? work : null),
  });
  const review = await runOneReview({ captureId: worker.capture });
  assert.deepEqual(review, {
    claimed: true, captureId: syntheticCapture, attempt: 1, applied: true,
    providerDecision: 'complete', commercialState: 'insufficient_evidence',
    provider: { name: 'gemini', model: geminiModel, httpStatus: 200, requestId: 'gemini_fixture-01' },
    usage: { inputTokens: 701, outputTokens: 179, thoughtTokens: 20, totalTokens: 900 },
  });
  assert.equal(worker.finish.p_lease, worker.lease);
  assert.equal(worker.finish.p_result.evidenceRevision, worker.revision);
  assert.equal(worker.finish.p_result.residentOutcome, 'valuation_pending');
  assert.equal(worker.finish.p_result.identification.modelNumber, 'WT-SYNTH-001');
  assert.deepEqual(worker.finish.p_result.provider, review.provider);
  assert.deepEqual(worker.finish.p_result.usage, review.usage);
  assert.deepEqual(worker.finish.p_result.commercial.buyerQuotes, []);
  assert.equal(await runOneReview({ captureId: worker.capture }), null);
  assert.equal(worker.calls.mock.calls.filter(({ arguments: [url] }) => url === `${geminiModelUrl}:generateContent`).length, 1);
  assert.equal(worker.calls.mock.callCount(), 6);
  assert.doesNotMatch(JSON.stringify(worker.finish), /Unpublished reasoning|gemini-fixture-secret/);
});

test('Gemini requires an explicit synthetic target and Free Tier confirmation before any claim', async (t) => {
  const worker = reviewWorkerFixture(t, { provider: 'gemini' });
  const policy = { category: 'provider_data_policy', phase: 'configuration', retryable: false };
  const rejectsPolicy = (error) => {
    assert.deepEqual(error.diagnostic, policy);
    return true;
  };
  await assert.rejects(runOneReview(), rejectsPolicy);
  await assert.rejects(runOneReview({ captureId: randomUUID() }), rejectsPolicy);
  assert.throws(() => selectReviewProvider(worker.capture, { ...process.env, VERCEL_ENV: 'production' }), rejectsPolicy);
  assert.throws(() => selectReviewProvider(worker.capture, { ...process.env, SUPABASE_EXPECTED_PROJECT_REF: 'wrong-project' }), rejectsPolicy);
  process.env.WATCHTOWER_GEMINI_FREE_TIER_CONFIRMED = '';
  await assert.rejects(runOneReview({ captureId: worker.capture }), rejectsPolicy);
  assert.equal(worker.calls.mock.callCount(), 0);
});

test('Gemini preflight authenticates the exact model without generation', async (t) => {
  reviewWorkerFixture(t, { provider: 'gemini' });
  const provider = selectReviewProvider(syntheticCapture);
  const call = t.mock.method(global, 'fetch', (url, options) => {
    assert.equal(url, geminiModelUrl);
    assert.equal(options.method ?? 'GET', 'GET');
    assert.equal(options.headers['x-goog-api-key'], 'gemini-fixture-secret');
    return Response.json({ name: `models/${geminiModel}`, supportedGenerationMethods: ['generateContent'] });
  });
  assert.deepEqual(await verifyReviewProvider(provider), {
    provider: 'gemini', model: geminiModel, authenticationHttp: 200, modelAvailable: true,
  });
  assert.equal(call.mock.callCount(), 1);
});

for (const [description, receiptOverrides] of [
  ['a different receipt hash', { imageSha256: 'b'.repeat(64) }],
  ['supplemental evidence', { additionalImageSha256: 'b'.repeat(64) }],
  ['a mismatched Resident', { residentUserId: randomUUID() }],
]) {
  test(`Gemini refuses ${description} before reading Storage`, async (t) => {
    const worker = reviewWorkerFixture(t, { provider: 'gemini', receiptOverrides });
    const review = await runOneReview({ captureId: worker.capture });
    assert.equal(review.providerDecision, 'exception');
    assert.equal(review.failure.phase, 'evidence_read');
    assert.equal(worker.finish.p_retry, false);
    assert.equal(worker.calls.mock.callCount(), 2);
  });
}

test('Gemini refuses corrupted bytes even when the receipt contains the approved hash', async (t) => {
  const worker = reviewWorkerFixture(t, { provider: 'gemini', downloadReply: () => new Response('wrong bytes') });
  const review = await runOneReview({ captureId: worker.capture });
  assert.equal(review.failure.category, 'image_processing');
  assert.equal(review.provider.requestId, null);
  assert.ok(!worker.calls.mock.calls.some(({ arguments: [url] }) => url.startsWith(geminiModelUrl)));
});

test('Gemini quota exhaustion is a terminal exception without another provider call', async (t) => {
  const worker = reviewWorkerFixture(t, { provider: 'gemini', providerReply: () => Response.json({
    error: { status: 'RESOURCE_EXHAUSTED', message: 'Check your plan and billing details. Private provider diagnostic.' },
  }, { status: 429, headers: { 'x-goog-request-id': 'gemini_quota-01' } }) });
  const review = await runOneReview({ captureId: worker.capture });
  assert.deepEqual(review.failure, { category: 'rate_limit', phase: 'provider_response', retryable: false, httpStatus: 429 });
  assert.deepEqual(review.provider, { name: 'gemini', model: geminiModel, httpStatus: 429, requestId: 'gemini_quota-01' });
  assert.equal(review.providerDecision, 'exception');
  assert.equal(worker.finish.p_retry, false);
  assert.equal(worker.calls.mock.callCount(), 5);
  assert.doesNotMatch(JSON.stringify([review, worker.finish]), /Private provider diagnostic/);
});

test('a transient Gemini error records its classification without requeuing the one authorized attempt', async (t) => {
  const worker = reviewWorkerFixture(t, { provider: 'gemini', providerReply: () => Response.json({}, { status: 503 }) });
  const review = await runOneReview({ captureId: worker.capture });
  assert.deepEqual(review.failure, { category: 'provider_unavailable', phase: 'provider_response', retryable: true, httpStatus: 503 });
  assert.equal(review.providerDecision, 'exception');
  assert.equal(worker.finish.p_retry, false);
  assert.equal(worker.calls.mock.callCount(), 5);
});

test('Gemini identification of synthetic evidence follows the existing exception and valuation safeguards', async (t) => {
  const worker = reviewWorkerFixture(t, { provider: 'gemini',
    providerReply: () => geminiReply({ evidenceOrigin: 'generated_or_manipulated' }),
  });
  const review = await runOneReview({ captureId: worker.capture });
  assert.equal(review.providerDecision, 'exception');
  assert.equal(review.provider.httpStatus, 200);
  assert.equal(worker.finish.p_result.identification.evidenceOrigin, 'generated_or_manipulated');
  assert.equal(Object.hasOwn(worker.finish.p_result, 'commercial'), false);
  assert.equal(worker.calls.mock.callCount(), 5);
});

for (const reply of [
  { fields: { confidence: '0.95' } },
  { fields: { estimated_value: 999 } },
  { fields: { manufacturer: undefined } },
  { finishReason: 'MAX_TOKENS' },
]) {
  test(`Gemini rejects invalid structured output (${Object.keys(reply.fields ?? reply).join()})`, async (t) => {
    const worker = reviewWorkerFixture(t, { provider: 'gemini', providerReply: () => geminiReply(reply) });
    const review = await runOneReview({ captureId: worker.capture });
    assert.deepEqual(review.failure, { category: 'response_parsing', phase: 'provider_response', retryable: false, httpStatus: 200 });
    assert.equal(review.usage.totalTokens, 900);
    assert.equal(worker.finish.p_retry, false);
    assert.equal(Object.hasOwn(worker.finish.p_result, 'identification'), false);
  });
}

test('a superseded Gemini result cannot replace the decision for the newer evidence revision', async (t) => {
  const worker = reviewWorkerFixture(t, { provider: 'gemini', finishReply: () => Response.json(false) });
  const review = await runOneReview({ captureId: worker.capture });
  assert.equal(review.applied, false);
  assert.equal(review.persistenceFailure.category, 'lease_rejected');
  assert.equal(worker.finish.p_lease, worker.lease);
  assert.equal(worker.finish.p_result.evidenceRevision, worker.revision);
  assert.equal(worker.calls.mock.calls.filter(({ arguments: [url] }) => url.endsWith('/rpc/resident_finish_secondary_review')).length, 1);
});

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
