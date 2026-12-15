'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { compareEvidencePhotos } = require('../server/evidence-comparison');

const manifest = [{ assetId: 'board', originalPhotoIds: ['original-board'], expectedQuantity: 1 }];
const photos = [
  { id: 'original-board', phase: 'original', imageBase64: 'YQ==' },
  { id: 'stage-wide', phase: 'staging', imageBase64: 'Yg==' },
];

function preview(t, overrides = {}) {
  const config = {
    VERCEL_ENV: 'preview',
    SCANNER_VISION_PROVIDER: 'cloudflare',
    SCANNER_VISION_MODEL: undefined,
    WATCHTOWER_EVIDENCE_VISION_PROVIDER: undefined,
    OPENROUTER_API_KEY: 'test-openrouter-key',
    ANTHROPIC_API_KEY: 'stale-anthropic-key',
    ...overrides,
  };
  for (const [name, value] of Object.entries(config)) {
    const previous = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
}

test('preview evidence comparison with no compatible provider stops before calling Anthropic', async (t) => {
  preview(t);
  const fetch = t.mock.method(global, 'fetch', () => assert.fail('Unexpected inference call'));
  await assert.rejects(compareEvidencePhotos(manifest, photos, 'staging'), { status: 503 });
  assert.equal(fetch.mock.callCount(), 0);
});

test('explicit free OpenRouter comparison sends labeled images and applies existing evidence rules', async (t) => {
  preview(t, { WATCHTOWER_EVIDENCE_VISION_PROVIDER: 'openrouter' });
  let payload;
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    payload = JSON.parse(options.body);
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      items: [{ assetId: 'board', photoIds: ['stage-wide'], outcome: 'matched', confidence: 0.95,
        apparentQuantity: 1, distinguishable: true, materialConsistency: 'consistent' }],
      findings: [], allVisibleMaterialsAccountedFor: true,
    }) } }] });
  });

  const report = await compareEvidencePhotos(manifest, photos, 'staging');
  assert.equal(report.visuallyMatched, true);
  assert.equal(report.model, 'openrouter/free');
  assert.deepEqual(report.items[0].checkpointPhotoIds, ['stage-wide']);
  assert.equal(payload.max_tokens, 2400);
  assert.deepEqual(payload.provider, { allow_fallbacks: false, require_parameters: true, data_collection: 'deny', zdr: true });
  const content = payload.messages[1].content;
  assert.equal(content[0].text, 'original photo original-board');
  assert.equal(content[1].image_url.url, 'data:image/jpeg;base64,YQ==');
  assert.equal(content[2].text, 'staging photo stage-wide');
  assert.equal(content[3].image_url.url, 'data:image/jpeg;base64,Yg==');
});

test('a paid model override cannot be used for OpenRouter evidence verification', async (t) => {
  preview(t, { WATCHTOWER_EVIDENCE_VISION_PROVIDER: 'openrouter', SCANNER_VISION_MODEL: 'paid/vision' });
  const fetch = t.mock.method(global, 'fetch', () => assert.fail('Unexpected inference call'));
  await assert.rejects(compareEvidencePhotos(manifest, photos, 'staging'), { status: 503 });
  assert.equal(fetch.mock.callCount(), 0);
});
