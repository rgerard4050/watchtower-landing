const assert = require('node:assert/strict');
const test = require('node:test');

function response(status, body) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function freshHandler() {
  for (const modulePath of ['../api/driver', '../server/pickup-verification']) {
    delete require.cache[require.resolve(modulePath)];
  }
  return require('../api/driver');
}

function driverFixture(context, overrides = {}) {
  const config = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    ANTHROPIC_API_KEY: 'anthropic-key',
    SUPABASE_PUBLISHABLE_KEY: undefined,
    SUPABASE_SECRET_KEY: undefined,
    SUPABASE_EXPECTED_PROJECT_REF: undefined,
    VERCEL_ENV: undefined,
    ...overrides,
  };
  const previousFetch = global.fetch;
  const setEnv = (values) => {
    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  const previous = Object.fromEntries(Object.keys(config).map((name) => [name, process.env[name]]));
  setEnv(config);
  context.after(() => {
    global.fetch = previousFetch;
    setEnv(previous);
  });
}

test('Driver map rejects a missing session', async (context) => {
  driverFixture(context);
  const res = createRes();
  await freshHandler()({ method: 'GET', query: { resource: 'map' }, headers: {} }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error.code, 'unauthorized');
});

test('Driver map returns only persisted open, located bounties and Active Load', async (context) => {
  const calls = [];
  driverFixture(context, { SUPABASE_SECRET_KEY: 'sb_secret_test-only' });
  global.fetch = async (url, options = {}) => {
    const value = String(url); calls.push({ url: value, options });
    if (value.includes('/auth/v1/user')) return response(200, { id: 'driver-1' });
    if (value.includes('/drivers?')) return response(200, [{ user_id: 'driver-1' }]);
    if (value.includes('/jobs?status=eq.PENDING')) return response(200, [{ id: 9, scan_id: 'scan-open', status: 'PENDING' }, { id: 10, scan_id: 'scan-stale', status: 'PENDING' }]);
    if (value.includes('/jobs?driver_id=eq.driver-1')) return response(200, [{ id: 7, scan_id: 'scan-load', status: 'PICKUP_VERIFIED', pickup_verified_at: '2026-08-09T12:00:00Z' }]);
    if (value.includes('/rest/v1/scans?id=in.(scan-load)')) return response(200, [{ id: 'scan-load', summary: 'Steel', items_seen: ['Steel'], pickup_lat: 29.1, pickup_lng: -82.1, bounty_status: 'claimed' }]);
    if (value.includes('/rest/v1/scans?id=in.(scan-open,scan-stale)')) return response(200, [
      { id: 'scan-open', items_seen: ['Copper'], pickup_lat: 29.2, pickup_lng: -82.2, pickup_photo_url: 'resident/collection/item/evidence.jpg', bounty_status: 'open' },
      { id: 'scan-stale', items_seen: ['Aluminum'], pickup_lat: 29.3, pickup_lng: -82.3, bounty_status: 'claimed' },
    ]);
    if (value.includes('/scan_offer_estimates_private?scan_id=in.(scan-load)')) return response(200, [{ scan_id: 'scan-load', driver_offer_usd: 2 }]);
    if (value.includes('/scan_offer_estimates_private?scan_id=in.(scan-open,scan-stale)')) return response(200, [
      { scan_id: 'scan-open', driver_offer_usd: 1.2 }, { scan_id: 'scan-stale', driver_offer_usd: 0.8 },
    ]);
    if (value.includes('/object/sign/collection-evidence/')) return response(200, { signedURL: '/object/sign/collection-evidence/token' });
    throw new Error(`Unexpected fetch ${value}`);
  };
  const res = createRes();
  await freshHandler()({ method: 'GET', query: { resource: 'map' }, headers: { authorization: 'Bearer driver-token' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.bounties.length, 1);
  assert.equal(res.body.bounties[0].jobId, 9);
  assert.equal(res.body.activeLoad.count, 1);
  assert.equal(res.body.activeLoad.estimatedDriverOfferUsd, 2);
  assert.equal(res.body.bounties[0].estimatedDriverOfferUsd, 1.2);
  assert.equal('estimatedRecoverableUsd' in res.body.bounties[0], false);
  assert.equal('residentOfferUsd' in res.body.bounties[0], false);
  assert.equal('watchtowerShareUsd' in res.body.bounties[0], false);
  assert.equal('est_high' in res.body.activeLoad.pickups[0].scan, false);
  assert.equal(calls[0].options.headers.apikey, 'anon-key');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer driver-token');
  assert.equal(calls[1].options.headers.apikey, 'sb_secret_test-only');
  assert.equal(calls[1].options.headers.Authorization, undefined);
  assert.ok(calls.some((call) => call.url.includes('/object/sign/collection-evidence/')));
});

test('Driver verification uploads immutable evidence and invokes the server-only atomic RPC', async (context) => {
  driverFixture(context);
  const evidenceId = '123e4567-e89b-42d3-a456-426614174000';
  const calls = [];
  global.fetch = async (url, options = {}) => {
    const value = String(url); calls.push({ url: value, options });
    if (value.includes('/auth/v1/user')) return response(200, { id: 'driver-1' });
    if (value.includes('/drivers?')) return response(200, [{ user_id: 'driver-1' }]);
    if (value.includes('/jobs?id=eq.22')) return response(200, [{ id: 22, scan_id: 'scan-22' }]);
    if (value.includes('api.anthropic.com')) return response(200, { content: [{ type: 'text', text: '{"looks_like_staged_material":true,"note":"Material is visible."}' }] });
    if (value.includes('/object/driver-pickup-evidence/')) return response(200, {});
    if (value.endsWith('/rest/v1/rpc/job_verify_pickup')) return response(200, { id: 22, status: 'PICKUP_VERIFIED' });
    if (value.includes('/jobs?driver_id=eq.driver-1')) return response(200, [{ id: 22, scan_id: 'scan-22', status: 'PICKUP_VERIFIED' }]);
    if (value.includes('/rest/v1/scans?id=in.(scan-22)')) return response(200, [{ id: 'scan-22', bounty_status: 'claimed' }]);
    if (value.includes('/scan_offer_estimates_private?scan_id=in.(scan-22)')) return response(200, [{ scan_id: 'scan-22', driver_offer_usd: 3 }]);
    throw new Error(`Unexpected fetch ${value}`);
  };
  const res = createRes();
  await freshHandler()({
    method: 'POST', query: { resource: 'verify' }, headers: { authorization: 'Bearer driver-token' },
    body: { jobId: 22, idempotencyKey: evidenceId, imageBase64: 'YWJj', latitude: 29.1, longitude: -82.1, gpsAccuracyM: 8 },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.job.status, 'PICKUP_VERIFIED');
  const upload = calls.find((call) => call.url.includes('/object/driver-pickup-evidence/'));
  assert.equal(upload.options.headers['x-upsert'], 'false');
  const rpc = calls.find((call) => call.url.endsWith('/rest/v1/rpc/job_verify_pickup'));
  const rpcBody = JSON.parse(rpc.options.body);
  assert.equal(rpcBody.p_driver_user_id, 'driver-1');
  assert.equal(rpcBody.p_object_path, `driver-1/22/${evidenceId}.jpg`);
  assert.equal(rpcBody.p_ai_verification.looks_like_staged_material, true);
});
