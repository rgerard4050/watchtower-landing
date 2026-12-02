const test = require('node:test');
const assert = require('node:assert/strict');
const inquiry = require('../api/business-inquiry');

const body = {
  requestId: '939a6a0d-92c4-4bcb-aa4b-cc7c49d2bade',
  business: 'Fixture property', name: 'Fixture contact', email: 'test@example.test',
  location: 'Ocala', details: 'Needs a material recovery review.',
};

function inquiryFixture(t) {
  const previous = process.env;
  process.env = {
    SUPABASE_URL: 'https://mxfpeayghriqoctjzqlz.supabase.co',
    SUPABASE_EXPECTED_PROJECT_REF: 'mxfpeayghriqoctjzqlz',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    SUPABASE_SECRET_KEY: 'sb_secret_fixture',
  };
  t.after(() => { process.env = previous; });
}

async function send(overrides = {}) {
  const result = { headers: {} };
  const res = {
    setHeader(key, value) { result.headers[key] = value; },
    status(status) { result.status = status; return this; },
    json(data) { result.data = data; },
    end() {},
  };
  await inquiry({ method: 'POST', headers: { origin: 'https://example.test', host: 'example.test' }, body, ...overrides }, res);
  return result;
}

test('rejects invalid or cross-origin submissions before storage', async (t) => {
  inquiryFixture(t);
  const storage = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected storage request'); });
  assert.equal((await send({ method: 'GET' })).status, 405);
  assert.equal((await send({ headers: { origin: 'https://other.test', host: 'example.test' } })).status, 403);
  assert.equal((await send({ body: { ...body, email: 'bad' } })).status, 400);
  assert.equal((await send({ body: { ...body, website: 'spam' } })).status, 400);
  assert.equal(storage.mock.callCount(), 0);
});

test('acknowledges storage success and uses a stable idempotency key', async (t) => {
  inquiryFixture(t);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options });
    return { ok: true };
  });
  assert.deepEqual((await send()).data, { received: true });
  assert.equal((await send()).status, 202);
  assert.equal(requests[0].url, 'https://mxfpeayghriqoctjzqlz.supabase.co/rest/v1/commercial_material_inquiries?on_conflict=id');
  assert.equal(requests[0].options.headers.Authorization, undefined);
  assert.match(requests[0].options.headers.Prefer, /ignore-duplicates/);
  assert.equal(requests[0].options.body, requests[1].options.body);
  assert.equal(JSON.parse(requests[0].options.body).id, body.requestId);
});

test('returns unavailable when the database rejects persistence', async (t) => {
  inquiryFixture(t);
  t.mock.method(globalThis, 'fetch', async () => ({ ok: false }));
  const result = await send({ body: { ...body, details: 'A valid question.' } });
  assert.equal(result.status, 503);
  assert.equal(result.data.received, undefined);
});

test('only advertises form availability when the private store responds', async (t) => {
  inquiryFixture(t);
  t.mock.method(globalThis, 'fetch', async (_url, options) => ({ ok: options.method === 'HEAD' }));
  assert.equal((await send({ method: 'HEAD' })).status, 204);
  globalThis.fetch.mock.mockImplementation(async () => ({ ok: false }));
  assert.equal((await send({ method: 'HEAD' })).status, 503);
});
