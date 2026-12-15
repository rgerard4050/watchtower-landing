const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const handler = require('../api/marketplace.js');
const repositoryRoot = path.resolve(__dirname, '..');

function response(status, body) {
  return new Response(body === undefined ? '' : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

async function invoke(options = {}) {
  const { method = 'POST', body = {} } = options;
  const resource = Object.prototype.hasOwnProperty.call(options, 'resource')
    ? options.resource
    : 'buyers';
  const res = createRes();
  await handler({ method, headers: options.headers, query: resource === undefined ? {} : { resource }, body }, res);
  return res;
}

function installOperatorFetch(finalBody, finalStatus = 200) {
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (calls.length === 1) return response(200, { id: 'operator-1', email: 'operator@example.test' });
    if (calls.length === 2) return response(200, [{ id: 'operator-1' }]);
    return response(finalStatus, finalBody);
  };
  return calls;
}

function marketplaceFixture(t) {
  const config = {
    SUPABASE_URL: 'https://mxfpeayghriqoctjzqlz.supabase.co',
    SUPABASE_ANON_KEY: 'test-anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
    SUPABASE_PUBLISHABLE_KEY: undefined,
    SUPABASE_SECRET_KEY: undefined,
    SUPABASE_EXPECTED_PROJECT_REF: 'mxfpeayghriqoctjzqlz',
    VERCEL: undefined,
    VERCEL_ENV: undefined,
  };
  const applyEnv = (values) => {
    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  const originalEnv = Object.fromEntries(Object.keys(config).map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    applyEnv(originalEnv);
  });
  applyEnv(config);
}

test('all legacy route forms rewrite to the correct marketplace resource', () => {
  const config = JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'vercel.json'), 'utf8'));
  const actual = new Map(config.rewrites.map(({ source, destination }) => [source, destination]));
  const expected = {
    '/api/buyers': '/api/marketplace?resource=buyers',
    '/api/buyers.js': '/api/marketplace?resource=buyers',
    '/api/listings': '/api/marketplace?resource=listings',
    '/api/listings.js': '/api/marketplace?resource=listings',
    '/api/offers': '/api/marketplace?resource=offers',
    '/api/offers.js': '/api/marketplace?resource=offers',
    '/api/generate-listing': '/api/agent-hub?resource=legacy-listing',
    '/api/generate-listing.js': '/api/agent-hub?resource=legacy-listing',
    '/api/transactions': '/api/marketplace?resource=transactions',
    '/api/transactions.js': '/api/marketplace?resource=transactions',
    '/api/resident-collection': '/api/resident?resource=collection',
    '/api/resident-collection.js': '/api/resident?resource=collection',
    '/api/resident-pickup': '/api/resident?resource=pickup',
    '/api/resident-pickup.js': '/api/resident?resource=pickup',
    '/api/resident-progression': '/api/resident?resource=progression',
    '/api/resident-progression.js': '/api/resident?resource=progression',
  };
  for (const [source, destination] of Object.entries(expected)) {
    assert.equal(actual.get(source), destination);
  }
});

test('method and same-origin CORS posture are preserved', async (t) => {
  marketplaceFixture(t);
  const res = await invoke({ method: 'OPTIONS' });
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.allow, 'POST');
  assert.equal(res.headers['access-control-allow-origin'], undefined);
  assert.equal(res.body.error, 'Method not allowed.');
});

test('private recovery queue authorizes the bearer identity and never publishes locked rows', async (t) => {
  marketplaceFixture(t);
  const calls = installOperatorFetch([{ id: 'fixture', item_count: 16 }]);
  assert.equal((await invoke({ resource: 'recovery', body: { access_token: 'body-token', action: 'list' } })).statusCode, 401);
  assert.equal(calls.length, 0);
  const allowed = await invoke({ resource: 'recovery', headers: { authorization: 'Bearer operator-token' }, body: { action: 'list' } });
  assert.equal(allowed.statusCode, 200);
  assert.equal(allowed.headers['cache-control'], 'no-store');
  assert.equal(allowed.body.collections[0].item_count, 16);
  assert.match(calls[2].url, /scan_collections\?status=eq\.STAGED_LOCKED/);
  assert.equal(calls[2].options.method,'GET');
});

test('Operator job evidence recovers the UUID-linked Intake and existing Passport identity', async (t) => {
  marketplaceFixture(t);
  const scanId = '00000000-0000-4000-8000-000000000011';
  const driverId = '00000000-0000-4000-8000-000000000012';
  const intakeId = '00000000-0000-4000-8000-000000000013';
  const calls = [];
  global.fetch = async (url, options = {}) => {
    const value = String(url);
    calls.push({ url: value, options });
    if (value.endsWith('/auth/v1/user')) return response(200, { id: 'operator-1' });
    if (value.includes('/rest/v1/operators?')) return response(200, [{ id: 'operator-1' }]);
    if (value.includes('/rest/v1/jobs?')) return response(200, [{
      id: 17, scan_id: scanId, driver_id: driverId, status: 'COMPLETED',
      intake_id: intakeId, passport_id: 41,
    }]);
    if (value.includes('/rest/v1/scan_collections?')) return response(200, []);
    if (value.includes('/rest/v1/job_pickup_evidence?')) return response(200, []);
    if (value.includes('/rest/v1/intakes?')) return response(200, [{
      id: intakeId, intake_number: 'INT-00000041', weight_lb: 10,
    }]);
    throw new Error(`Unexpected recovery fixture request: ${value}`);
  };

  const result = await invoke({
    resource: 'recovery',
    headers: { authorization: 'Bearer operator-token' },
    body: { action: 'job_evidence', jobId: 17 },
  });

  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body.intake, {
    id: intakeId, intake_number: 'INT-00000041', weight_lb: 10,
  });
  assert.equal(result.body.passportId, 41);
  assert.ok(calls.some(({ url }) => url.includes(`/rest/v1/intakes?id=eq.${intakeId}`)));
});

test('quote intake requires a bearer Operator and records only reviewed inactive candidates', async (t) => {
  marketplaceFixture(t);
  const calls = installOperatorFetch({ candidateCount: 1 });
  const resource = 'valuation';
  const headers = { authorization: 'Bearer operator-token' };
  const row = {
    rateId: 'direct-quote', buyerId: 'fixture', buyerName: 'Test Buyer', facility: 'Test yard',
    materialId: 'aluminum_ubc', tradeGrade: 'UBC', currency: 'USD', unit: 'lb', pricePerLb: 1,
    minWeightLb: 0, maxWeightLb: 200, effectiveAt: new Date(Date.now() - 3_600_000).toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(), evidenceReference: 'quote-1',
    verified: true, active: true, sourceType: 'confirmed_buyer_quote',
  };
  const batch = { sourceKind: 'manual_quote', sourceReference: 'quote-1', authorizationReference: 'access-1', rows: [row] };
  const denied = await invoke({ resource, body: { access_token: 'body-token', action: 'preview_quote_import', batch } });
  assert.equal(denied.statusCode, 401);
  assert.equal(denied.headers['cache-control'], 'no-store');
  assert.equal(calls.length, 0);
  const preview = await invoke({ resource, headers, body: { action: 'preview_quote_import', batch } });
  assert.equal(preview.statusCode, 200);
  assert.equal(calls.length, 2);
  calls.length = 0;
  const recorded = await invoke({ resource, headers, body: { action: 'record_quote_import', fingerprint: preview.body.batch.fingerprint, batch } });
  assert.equal(recorded.statusCode, 200);
  assert.match(calls[2].url, /\/rpc\/operator_record_buyer_rate_import$/);
  const sent = JSON.parse(calls[2].options.body);
  assert.equal(sent.p_operator_id, 'operator-1');
  assert.equal(sent.p_candidates[0].sourceType, 'import_candidate');
  assert.equal(sent.p_candidates[0].active, false);
  assert.equal(sent.p_candidates[0].verified, false);
});

test('public catalog records are private to Operators, even with a known revision', async (t) => {
  marketplaceFixture(t);
  const revision = 'a'.repeat(64);
  const body = { action: 'catalog_snapshot', sourceId: 'cmc-orlando', revision };
  const headers = { authorization: 'Bearer session-token' };
  const resource = 'valuation';
  const residentCalls = [];
  global.fetch = async (url) => {
    residentCalls.push(String(url));
    return String(url).endsWith('/user') ? response(200, { id: 'resident-1' }) : response(200, []);
  };
  assert.equal((await invoke({ resource, body, headers })).statusCode, 403);
  assert.equal(residentCalls.length, 2);
  assert.equal((await invoke({ resource, body: { ...body, access_token: 'body-token' } })).statusCode, 401);

  const raw = { rawPrice: '4.55/LB', grade: 'Fixture copper' };
  const calls = installOperatorFetch([{ rows: [raw] }]);
  const allowed = await invoke({ resource, body, headers });
  assert.equal(allowed.statusCode, 200);
  assert.equal(allowed.headers['cache-control'], 'no-store');
  assert.deepEqual(allowed.body.snapshot.rows, [raw]);
  assert.match(calls[2].url, /buyer_public_catalog_snapshots\?source_id=eq.cmc-orlando/);
});

test('saved asset revaluation derives the amount from approved inputs and replays the original audit', async (t) => {
  marketplaceFixture(t);
  const itemId = '00000000-0000-4000-8000-000000000001';
  const approvalId = '00000000-0000-4000-8000-000000000002';
  const requestId = '00000000-0000-4000-8000-000000000003';
  const rate = {
    rateId: 'test-quote', buyerId: 'test-buyer', buyerName: 'Test Buyer', materialId: 'aluminum_ubc', tradeGrade: 'UBC',
    verified: true, active: true, verifiedBy: 'operator', sourceType: 'confirmed_buyer_quote', evidenceReference: 'doc-1',
    pricePerLb: 2, minWeightLb: 0, maxWeightLb: 200, currency: 'USD', unit: 'lb',
    effectiveAt: new Date(Date.now() - 3_600_000).toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  };
  const approved = { id: approvalId, approved_by: 'operator-1', expires_at: rate.expiresAt, buyer_rate: rate,
    measurement: { tradeGrade: 'UBC', weightLb: 100, nonPayablePercent: 25, weightBasis: 'verified_scale',
      evidenceReference: 'scale', verifiedBy: 'operator', safetyConfirmed: true, hazardDetected: false, preparationRequired: false },
    recovery_costs: { evidenceReference: 'costs', processingCostCents: 100, transportCostCents: 100, additionalCostCents: 0, minimumContributionCents: 100 },
  };
  const context = { available: true, version: 4, approval: approved, identification: {
    acquisition: { inventoryAllowed: true }, acquisitionCategory: 'raw_metal', pricingMaterialId: 'aluminum_ubc', objectName: 'Aluminum cans',
  } };
  const recorded = { request_id: requestId, estimated_gross_usd: 150 };
  let correction = null;
  const responses = [];
  global.fetch = async (url, options) => {
    if (String(url).endsWith('/user')) return response(200, { id: 'operator-1' });
    if (String(url).includes('/operators?')) return response(200, [{ id: 'operator-1' }]);
    responses.push({ url: String(url), body: JSON.parse(options.body) });
    if (String(url).endsWith('valuation_context')) return response(200, context);
    if (String(url).endsWith('operator_read_asset_classification')) return response(200, correction);
    if (String(url).endsWith('operator_check_classification_eligibility')) return response(200, false);
    return response(200, recorded);
  };
  const options = { resource: 'valuation', headers: { authorization: 'Bearer operator-token' } };
  const preview = await invoke({ ...options, body: { action: 'preview_revaluation', itemId } });
  assert.equal(preview.body.offer.residentHighUsd, 45);
  assert.equal(preview.body.approval, undefined);
  const apply = { action: 'apply_revaluation', itemId, approvalId, requestId, expectedVersion: 4,
    reason: ' Verified weights. ', estimatedGrossUsd: 9999, operatorId: 'forged' };
  assert.equal((await invoke({ ...options, body: { ...apply, expectedVersion: 3 } })).statusCode, 409);
  const result = await invoke({ ...options, body: apply });
  assert.deepEqual(result.body.recorded, recorded);
  assert.match(responses.at(-1).url, /\/rpc\/operator_apply_saved_asset_valuation$/);
  assert.equal(responses.at(-1).body.p_expected_gross_usd, 150);
  assert.equal(responses.at(-1).body.p_operator_id, 'operator-1');
  assert.equal(responses.at(-1).body.p_reason, 'Verified weights.');
  context.available = false;
  context.recorded = recorded;
  assert.deepEqual((await invoke({ ...options, body: apply })).body.recorded, recorded);

  context.available = true;
  context.recorded = null;
  const quotation = { buyerName: 'Fixture buyer', facility: 'Fixture facility', materialId: rate.materialId, tradeGrade: rate.tradeGrade,
    quoteEvidence: 'Test quote document', scaleEvidence: 'Test weight ticket', costEvidence: 'Test worksheet', confirmedQuote: true,
    effectiveAt: rate.effectiveAt, expiresAt: rate.expiresAt, pricePerLb: 2, minWeightLb: 0, maxWeightLb: 200,
    weightLb: 100, nonPayablePercent: 25, weightBasis: 'verified_scale', safetyConfirmed: true,
    processingCostCents: 100, transportCostCents: 100, additionalCostCents: 0, minimumContributionCents: 100,
  };
  const manual = { ...apply, action: 'record_manual_revaluation', quote: quotation };
  const invalidExpiry = await invoke({ ...options, body: {
    ...manual, action: 'preview_manual_revaluation',
    quote: { ...quotation, expiresAt: '2027-02-30T12:00:00-05:00' },
  } });
  assert.equal(invalidExpiry.statusCode, 422);
  const manualPreview = await invoke({ ...options, body: { ...manual, action: 'preview_manual_revaluation' } });
  assert.equal(manualPreview.body.offer.residentHighUsd, 45);
  assert.equal((await invoke({ ...options, body: { ...manual, quote: { ...quotation, confirmedQuote: false } } })).statusCode, 422);
  assert.deepEqual((await invoke({ ...options, body: manual })).body.recorded, recorded);
  assert.match(responses.at(-1).url, /\/rpc\/operator_record_saved_asset_quote$/);
  assert.equal(responses.at(-1).body.p_gross, 150);
  assert.equal(responses.at(-1).body.p_rate.verifiedBy, 'operator-1');
  correction = { request_id: requestId, material_id: 'electronics_parts' };
  const stale = await invoke({ ...options, body: { action: 'preview_revaluation', itemId } });
  assert.equal(stale.statusCode, 200);
  assert.equal(stale.body.offer, null);
  assert.deepEqual(stale.body.allowedMaterials, []);
  assert.equal((await invoke({ ...options, body: apply })).statusCode, 409);
  assert.equal((await invoke({ ...options, body: manual })).statusCode, 422);
});

test('review audit records the authenticated Operator, without publishing or settling', async (t) => {
  marketplaceFixture(t);
  const calls = installOperatorFetch({ decision: 'hold' });
  const collectionId = '00000000-0000-4000-8000-000000000001';
  const requestId = '00000000-0000-4000-8000-000000000002';
  const res = await invoke({
    resource: 'recovery', headers: { authorization: 'Bearer operator-token' },
    body: { action: 'record_review', collectionId, requestId, decision: 'hold', reason: 'Check label.', finalPhotoReviewed: false, operatorId: 'fake' },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 3);
  assert.match(calls[2].url, /\/rpc\/operator_record_collection_review$/);
  assert.deepEqual(JSON.parse(calls[2].options.body), {
    p_operator_id: 'operator-1', p_collection_id: collectionId, p_request_id: requestId,
    p_decision: 'hold', p_reason: 'Check label.', p_final_photo_reviewed: false,
  });
});

test('invalid resource and malformed JSON return normalized errors before Supabase', async (t) => {
  marketplaceFixture(t);
  let fetchCalled = false;
  global.fetch = async () => { fetchCalled = true; return response(500, {}); };

  const missing = await invoke({ resource: undefined, body: {} });
  assert.equal(missing.statusCode, 400);
  assert.equal(missing.body.code, 'INVALID_RESOURCE');

  const repeated = await invoke({ resource: ['buyers', 'offers'], body: {} });
  assert.equal(repeated.statusCode, 400);

  const malformed = await invoke({ resource: 'buyers', body: '{bad json' });
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.body.code, 'INVALID_JSON');
  assert.equal(fetchCalled, false);
});

test('invalid session remains 401', async (t) => {
  marketplaceFixture(t);
  global.fetch = async () => response(401, { message: 'invalid token' });
  const res = await invoke({ body: { access_token: 'invalid', action: 'list' } });
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'Not signed in.');
  assert.equal(res.body.code, 'NOT_SIGNED_IN');
});

test('authenticated non-operator remains 403', async (t) => {
  marketplaceFixture(t);
  let call = 0;
  global.fetch = async () => {
    call += 1;
    return call === 1 ? response(200, { id: 'user-1' }) : response(200, []);
  };
  const res = await invoke({ body: { access_token: 'valid', action: 'list' } });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'OPERATOR_REQUIRED');
});

for (const scenario of [
  { resource: 'buyers', key: 'buyers', result: [{ id: 1 }], path: '/rest/v1/buyers?select=' },
  { resource: 'listings', key: 'listings', result: [{ id: 2 }], path: '/rest/v1/material_listings?select=' },
  { resource: 'offers', key: 'offers', result: [{ id: 3 }], path: '/rest/v1/offers?select=' },
  { resource: 'transactions', key: 'transactions', result: [{ id: 4 }], path: '/rest/v1/marketplace_transactions?select=' },
]) {
  test(`${scenario.resource} list preserves response shape and dispatch target`, async (t) => {
    marketplaceFixture(t);
    const calls = installOperatorFetch(scenario.result);
    const res = await invoke({
      resource: scenario.resource,
      body: { access_token: 'valid', action: 'list' },
    });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { [scenario.key]: scenario.result });
    assert.match(calls[2].url, new RegExp(scenario.path.replace(/[?]/g, '\\?')));
  });
}

test('listing create uses the authenticated operator and preserves listing shape', async (t) => {
  marketplaceFixture(t);
  const calls = installOperatorFetch([{ id: 8, status: 'DRAFT' }]);
  const res = await invoke({
    resource: 'listings',
    body: {
      access_token: 'valid',
      action: 'create',
      manifest_id: 7,
      material_type: 'Copper',
      available_weight: 20,
      seller_id: 'attacker-controlled',
    },
  });
  assert.deepEqual(res.body, { listing: { id: 8, status: 'DRAFT' } });
  const inserted = JSON.parse(calls[2].options.body);
  assert.equal(inserted.seller_id, 'operator-1');
});

test('offer accept preserves RPC name, actor, arguments, and response shape', async (t) => {
  marketplaceFixture(t);
  const transaction = { id: 9, status: 'PENDING' };
  const calls = installOperatorFetch(transaction);
  const res = await invoke({
    resource: 'offers',
    body: { access_token: 'valid', action: 'accept', offer_id: 12 },
  });
  assert.deepEqual(res.body, { transaction });
  assert.match(calls[2].url, /\/rest\/v1\/rpc\/accept_offer$/);
  assert.deepEqual(JSON.parse(calls[2].options.body), {
    p_operator_id: 'operator-1',
    p_offer_id: 12,
  });
});

test('transaction completion preserves RPC name, actor, arguments, and response shape', async (t) => {
  marketplaceFixture(t);
  const transaction = { id: 9, status: 'COMPLETED' };
  const calls = installOperatorFetch(transaction);
  const res = await invoke({
    resource: 'transactions',
    body: { access_token: 'valid', action: 'complete', transaction_id: 9 },
  });
  assert.deepEqual(res.body, { transaction });
  assert.match(calls[2].url, /\/rest\/v1\/rpc\/complete_transaction$/);
  assert.deepEqual(JSON.parse(calls[2].options.body), {
    p_operator_id: 'operator-1',
    p_transaction_id: 9,
  });
});

test('stale offer rejection remains 409 with a string error', async (t) => {
  marketplaceFixture(t);
  installOperatorFetch([]);
  const res = await invoke({
    resource: 'offers',
    body: { access_token: 'valid', action: 'reject', offer_id: 11 },
  });
  assert.equal(res.statusCode, 409);
  assert.equal(typeof res.body.error, 'string');
  assert.equal(res.body.code, 'OFFER_NOT_PENDING');
});

test('the recovery release packages seven handlers including private commercial inquiry intake', () => {
  const ignored = new Set(
    fs.readFileSync(path.join(repositoryRoot, '.vercelignore'), 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
  );
  const requiredExclusions = [
    'api/create-checkout/route.js',
    'api/scan-operator.js',
    'api/grade.js',
    'api/verify-pickup.js',
    'api/buyers.js',
    'api/listings.js',
    'api/offers.js',
    'api/transactions.js',
    'api/resident-collection.js',
    'api/resident-pickup.js',
    'api/create-business-checkout.js',
    'api/create-checkout.js',
    'api/driver-connect-onboarding.js',
    'api/driver-connect-return.js',
    'api/pay-driver.js',
    'api/stripe-webhook.js',
    '/apps/',
    '/sites/',
  ];
  for (const file of requiredExclusions) assert.equal(ignored.has(file), true, file);

  function apiFiles(directory) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const absolute = path.join(directory, entry.name);
      return entry.isDirectory() ? apiFiles(absolute) : [absolute];
    });
  }
  const deployable = apiFiles(path.join(repositoryRoot, 'api'))
    .filter((file) => file.endsWith('.js'))
    .map((file) => path.relative(repositoryRoot, file).replaceAll(path.sep, '/'))
    .filter((file) => !ignored.has(file));

  assert.deepEqual(deployable.sort(), [
    'api/agent-hub.js',
    'api/business-inquiry.js',
    'api/driver.js',
    'api/marketplace.js',
    'api/resident.js',
    'api/scan.js',
  ]);
  assert.equal(ignored.has('api/compass.py'), false);
  assert.equal(fs.existsSync(path.join(repositoryRoot, 'api/compass.py')), true);
  for (const file of requiredExclusions) assert.equal(deployable.includes(file), false, file);
});

test('private recovery preparation uses authenticated actor, validates commands and maps stale versions', async (t) => {
  marketplaceFixture(t);
  const itemId='00000000-0000-4000-8000-000000000011';
  const requestId='00000000-0000-4000-8000-000000000012';
  const body={action:'record_recovery_plan',itemId,requestId,expectedVersion:3,pathway:'hold',buyerProspect:'Fixture',evidenceNeeded:'Label',commercialNotes:'Unverified',nextAction:' Obtain quote ',operatorId:'spoofed'};
  const resource='valuation',headers={authorization:'Bearer operator-token'};
  const calls=installOperatorFetch({request_id:requestId});
  assert.equal((await invoke({resource,body})).statusCode,401);
  assert.equal(calls.length,0);
  assert.equal((await invoke({resource,headers,body:{...body,pathway:'publish'}})).statusCode,422);
  assert.equal(calls.length,2);
  calls.length=0;
  const result=await invoke({resource,headers,body});
  assert.equal(result.statusCode,200);
  assert.equal(result.headers['cache-control'],'no-store');
  assert.match(calls[2].url,/operator_record_asset_recovery_plan$/);
  assert.deepEqual(JSON.parse(calls[2].options.body),{p_operator_id:'operator-1',p_item_id:itemId,p_request_id:requestId,p_expected_version:3,p_pathway:'hold',p_buyer_prospect:'Fixture',p_evidence_needed:'Label',p_commercial_notes:'Unverified',p_next_action:'Obtain quote'});
  const reads=installOperatorFetch([{request_id:requestId}]);
  const history=await invoke({resource,headers,body:{action:'read_recovery_plans',itemId}});
  assert.equal(history.statusCode,200);
  assert.equal(history.body.plans[0].request_id,requestId);
  assert.match(reads[2].url,/operator_read_asset_recovery_plans$/);
  installOperatorFetch({code:'40001',message:'Collection changed.'},400);
  assert.equal((await invoke({resource,headers,body})).statusCode,409);
  global.fetch=async url=>String(url).endsWith('/user')?response(200,{id:'resident-1'}):response(200,[]);
  assert.equal((await invoke({resource,headers,body})).statusCode,403);
});

test("classification correction enforces authorization and evidence",async(t)=>{marketplaceFixture(t);const itemId="00000000-0000-4000-8000-000000000011",requestId="00000000-0000-4000-8000-000000000012",resource="valuation",headers={authorization:"Bearer operator-token"},body={action:"record_classification",itemId,requestId,expectedVersion:9,objectName:"Laptop heat sink assembly",materialId:"electronics_parts",reason:"Physical inspection",evidenceReference:"Saved asset photo",operatorId:"spoofed"};let calls=installOperatorFetch({request_id:requestId});assert.equal((await invoke({resource,body})).statusCode,401);assert.equal(calls.length,0);for(const invalid of [{materialId:"battery"},{materialId:"copper_scrap"},{evidenceReference:""},{reason:""},{expectedVersion:-1},{itemId:"invalid"}]){calls=installOperatorFetch({});assert.equal((await invoke({resource,headers,body:{...body,...invalid}})).statusCode,422);assert.equal(calls.length,2)}calls=installOperatorFetch({request_id:requestId});const result=await invoke({resource,headers,body});assert.equal(result.statusCode,200);assert.match(calls[2].url,/operator_record_classification_correction$/);assert.deepEqual(JSON.parse(calls[2].options.body),{p_operator_id:"operator-1",p_item_id:itemId,p_request_id:requestId,p_expected_version:9,p_object_name:body.objectName,p_material_id:body.materialId,p_reason:body.reason,p_evidence_reference:body.evidenceReference});for(const code of ["40001","55000"]){installOperatorFetch({code,message:"Correction rejected"},400);assert.equal((await invoke({resource,headers,body})).statusCode,409)}for(const eligible of [true,false]){calls=installOperatorFetch(eligible);const check=await invoke({resource,headers,body:{action:"check_classification",itemId}});assert.equal(check.statusCode,200);assert.equal(check.body.eligible,eligible);assert.match(calls[2].url,/operator_check_classification_eligibility$/)}global.fetch=async url=>String(url).endsWith("/user")?response(200,{id:"resident-1"}):response(200,[]);assert.equal((await invoke({resource,headers,body})).statusCode,403)});

test('malformed authorization cannot fall back to legacy credentials', async (t) => {
  marketplaceFixture(t);
  const calls = installOperatorFetch([]);
  for (const authorization of ['Basic attacker', '', 'Bearer two tokens']) {
    const result = await invoke({ headers: { authorization }, body: { access_token: 'legacy-token', action: 'list' } });
    assert.equal(result.statusCode, 401);
  }
  assert.equal(calls.length, 0);
});

test('marketplace bearer identity is forwarded and takes precedence over body token', async (t) => {
  marketplaceFixture(t);
  const calls = installOperatorFetch([]);
  const result = await invoke({ headers: { authorization: 'Bearer header-token' }, body: { access_token: 'legacy-token', action: 'list' } });
  assert.equal(result.statusCode, 200);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer header-token');
  const source = fs.readFileSync(path.join(repositoryRoot, 'operations', 'marketplace.html'), 'utf8');
  assert.ok(source.includes("'Authorization': `Bearer ${token || ''}`"));
  assert.doesNotMatch(source, /JSON\.stringify\(\{\s*access_token:/);
});
