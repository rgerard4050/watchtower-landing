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

test.beforeEach(() => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon';
  process.env.ANTHROPIC_API_KEY = 'anthropic-test';
  process.env.ANALYSIS_SIGNING_SECRET = 'analysis-test';
  delete process.env.SUPABASE_EXPECTED_PROJECT_REF;
  delete process.env.VERCEL_ENV;
});

test('authenticated scan analyzes one image and does not depend on database lifecycle RPCs', async () => {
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
            text: JSON.stringify({
              summary: 'Copper wire.',
              estimated_value_low: 2,
              estimated_value_high: 80,
              items_seen: ['Copper'],
              contains_recyclable_material: true,
              coaching_tip: 'Separate clean wire.',
              safety_warning: ''
            })
          }]
        })
      };
    }
    throw new Error(`Unexpected request: ${url}`);
  };

  const captureId = crypto.randomUUID();
  const res = response();
  await freshHandler()({
    method: 'POST',
    headers: { authorization: 'Bearer resident-token' },
    body: { captureId, imageBase64: Buffer.from('jpeg').toString('base64'), mediaType: 'image/jpeg' }
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.summary, 'Copper wire.');
  assert.equal(res.body.resident_offer, 24);
  assert.equal('resident_offer_low' in res.body, false);
  assert.equal('resident_offer_high' in res.body, false);
  assert.equal('estimated_value_high' in res.body, false);
  assert.equal(res.body.captureId, undefined);
  assert.equal(calls.filter(({ url }) => url.includes('api.anthropic.com')).length, 1);
  assert.equal(calls.some(({ url }) => url.includes('/rpc/')), false);
  assert.ok(res.body.analysis_token);
});

test('analysis token is encrypted and does not expose gross material estimates', async () => {
  process.env.ANALYSIS_SIGNING_SECRET = 'analysis-test';
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: 'resident' }) };
    return {
      ok: true,
      json: async () => ({ content: [{ type: 'text', text: JSON.stringify({
        summary: 'Copper', estimated_value_low: 10, estimated_value_high: 100, items_seen: ['Copper'],
        contains_recyclable_material: true,
      }) }] }),
    };
  };
  const res = response();
  await freshHandler()({
    method: 'POST',
    headers: { authorization: 'Bearer test-token' },
    body: { captureId: crypto.randomUUID(), imageBase64: 'YWJj', mediaType: 'image/jpeg' },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.resident_offer, 30);
  assert.equal('resident_offer_low' in res.body, false);
  assert.equal('resident_offer_high' in res.body, false);
  assert.equal(JSON.stringify(res.body).includes('estimatedValueHigh'), false);
  assert.equal('estimated_value_high' in res.body, false);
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

test('rejects invalid IDs, unsupported media, malformed base64, and oversized photos', async () => {
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: 'resident' }) };
    throw new Error('Invalid images must not reach the provider.');
  };
  const handler = freshHandler();
  const valid = { captureId: crypto.randomUUID(), imageBase64: 'YWJj', mediaType: 'image/jpeg' };
  const cases = [
    { ...valid, captureId: 'not-a-uuid' },
    { ...valid, mediaType: 'text/plain' },
    { ...valid, imageBase64: 'not base64' },
    { ...valid, imageBase64: 'A'.repeat(4 * 1024 * 1024 + 4) }
  ];
  for (const body of cases) {
    const res = response();
    await handler({ method: 'POST', headers: { authorization: 'Bearer resident-token' }, body }, res);
    assert.equal(res.statusCode, 422);
  }
});

test('rejects incomplete or malformed model output instead of returning success-shaped data', async () => {
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: 'resident' }) };
    return { ok: true, json: async () => ({ content: [{ type: 'text', text: '{"summary":"missing values"}' }] }) };
  };
  const res = response();
  await freshHandler()({
    method: 'POST',
    headers: { authorization: 'Bearer resident-token' },
    body: { captureId: crypto.randomUUID(), imageBase64: 'YWJj', mediaType: 'image/jpeg' }
  }, res);
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.error.code, 'invalid_analysis');
});

test('rejects non-material images without issuing an analysis token', async () => {
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: 'resident' }) };
    return {
      ok: true,
      json: async () => ({ content: [{ type: 'text', text: JSON.stringify({
        summary: 'A person in a room.',
        estimated_value_low: 0,
        estimated_value_high: 0,
        items_seen: [],
        contains_recyclable_material: false,
      }) }] }),
    };
  };
  const res = response();
  await freshHandler()({
    method: 'POST',
    headers: { authorization: 'Bearer resident-token' },
    body: { captureId: crypto.randomUUID(), imageBase64: 'YWJj', mediaType: 'image/jpeg' },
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
