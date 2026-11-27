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
            text: JSON.stringify(({ recoverable_object: true, object_name: 'Copper wire', primary_material: 'Copper wire', secondary_materials: [], assembly_state: 'loose_material', recovery_pathway: 'material_recycling', confidence: 0.91 }))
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
  assert.equal(res.body.summary, 'Copper wire');
  assert.equal(res.body.resident_offer, null);
  assert.equal(res.body.can_add, false);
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
      json: async () => ({ content: [{ type: 'text', text: JSON.stringify(({ recoverable_object: true, object_name: 'Copper wire', primary_material: 'Copper wire', secondary_materials: [], assembly_state: 'loose_material', recovery_pathway: 'material_recycling', confidence: 0.91 })) }] }),
    };
  };
  const res = response();
  await freshHandler()({
    method: 'POST',
    headers: { authorization: 'Bearer test-token' },
    body: { captureId: crypto.randomUUID(), imageBase64: 'YWJj', mediaType: 'image/jpeg' },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.resident_offer, null);
  assert.equal(res.body.can_add, false);
  assert.equal('resident_offer_low' in res.body, false);
  assert.equal('resident_offer_high' in res.body, false);
  assert.equal(JSON.stringify(res.body).includes('estimatedValueHigh'), false);
  assert.equal('estimated_value_high' in res.body, false);
});

test('identifies an intact laptop and sends supplemental evidence under one capture', async () => {
  let providerPayload;
  global.fetch = async (url, options) => {
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: 'resident' }) };
    providerPayload = JSON.parse(options.body);
    return { ok: true, json: async () => ({ content: [{ type: 'text', text: JSON.stringify({
      recoverable_object: true, object_name: 'Laptop', assembly_state: 'complete_product',
      manufacturer: null, model_number: null, confidence: 0.92, recovery_pathway: 'reuse',
      recovery_alternatives: ['refurbishment', 'replacement_parts'], additional_evidence: ['manufacturer_label'],
      primary_material: 'Aluminum', secondary_materials: ['HDPE'], estimated_value_high: 999,
    }) }] }) };
  };
  const res = response();
  await freshHandler()({ method: 'POST', headers: { authorization: 'Bearer resident-token' }, body: {
    captureId: crypto.randomUUID(), imageBase64: 'YWJj', additionalImageBase64: 'ZGVm', mediaType: 'image/jpeg',
  } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.identification.objectName, 'Laptop');
  assert.equal(res.body.identification.manufacturer, null);
  assert.equal(res.body.identification.recoveryPathway, 'reuse');
  assert.deepEqual(res.body.identification.evidenceRequired, ['manufacturer_label']);
  assert.equal(res.body.resident_offer, null);
  assert.equal(providerPayload.messages[0].content.filter((block) => block.type === 'image').length, 2);
  const bound = require('../server/resident').verifyAnalysis(res.body.analysis_token);
  assert.equal(bound.additionalImageSha256, crypto.createHash('sha256').update('def').digest('hex'));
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
    assert.equal(res.statusCode, body.imageBase64.length > 4_000_000 ? 413 : 422);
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
      json: async () => ({ content: [{ type: 'text', text: JSON.stringify({ recoverable_object: false, confidence: 1, assembly_state: 'unknown', recovery_pathway: 'specialist_review' }) }] }),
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
