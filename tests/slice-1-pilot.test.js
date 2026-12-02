'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const handlers = {
  payout: require('../api/pay-driver'),
  webhook: require('../api/stripe-webhook'),
};

for (const [name, handler] of Object.entries(handlers)) {
  test(`direct pilot ${name} returns 403 before reading the request or contacting services`, async () => {
    const req = { get method() { throw new Error('pilot denial must run before request processing'); } };
    const res = {
      statusCode: null,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    };
    await handler(req, res);
    assert.equal(res.statusCode, 403);
    assert.match(res.body.error, /nonpayable/i);
  });
}

test('the cutover build accepts only a staging Preview and rejects live payment keys', () => {
  const { assertPilotPreviewBuild } = require('../server/pilot-isolation');
  const staging = {
    VERCEL_ENV: 'preview',
    SUPABASE_EXPECTED_PROJECT_REF: 'mxfpeayghriqoctjzqlz',
    SUPABASE_URL: 'https://mxfpeayghriqoctjzqlz.supabase.co',
  };
  assert.doesNotThrow(() => assertPilotPreviewBuild(staging));
  for (const overrides of [
    { VERCEL_ENV: 'production' },
    { VERCEL_ENV: undefined },
    { SUPABASE_EXPECTED_PROJECT_REF: undefined },
    { SUPABASE_URL: 'https://example.invalid' },
    { STRIPE_SECRET_KEY: 'sk_' + 'live_' + 'synthetic' },
    { STRIPE_SECRET_KEY: 'rk_' + 'live_' + 'synthetic' },
  ]) {
    assert.throws(() => assertPilotPreviewBuild({ ...staging, ...overrides }));
  }
});
