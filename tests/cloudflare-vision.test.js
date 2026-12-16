'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { schema } = require('../server/asset-identification');
const { analyzeWithCloudflare } = require('../server/cloudflare-vision');

function structured(overrides = {}) {
  return {
    recoverable_object: true, evidence_origin: 'uncertain', acquisition_category: 'circuit_board',
    object_name: 'Laptop motherboard', manufacturer: null, model_number: null,
    product_category: 'laptop circuit board', assembly_state: 'component',
    primary_material: 'Printed circuit board', secondary_materials: [],
    visible_condition: 'uncertain', completeness: 'uncertain', confidence: 0.93,
    handling_observation: 'ordinary_component_risk', additional_evidence: [],
    recovery_pathway: 'component_recovery', recovery_alternatives: [], coaching_tip: 'Photograph both sides.',
    ...overrides
  };
}

for (const [visionLabel, expectedOrigin] of [
  ['camera_scene', 'camera_scene'],
  ['**camera_scene**', 'camera_scene'],
  ['screen_or_print', 'screen_or_print'],
  ['generated_or_manipulated', 'generated_or_manipulated'],
  ['uncertain', 'uncertain']
]) {
  test('Cloudflare respects vision evidence origin: ' + visionLabel, async (context) => {
    process.env.VERCEL_ENV = 'preview';
    process.env.CLOUDFLARE_API_TOKEN = 'test';
    process.env.CLOUDFLARE_ACCOUNT_ID = 'test';
    let count = 0;
    const seen = [];
    context.mock.method(global, 'fetch', async (url, options) => {
      count++;
      const payload = JSON.parse(options.body);
      seen.push(payload);
      return { ok: true, json: async () => ({
        success: true, result: count === 1
          ? { response: 'EVIDENCE_ORIGIN: ' + visionLabel + '\nLaptop motherboard with chips, ports and mounting holes.' }
          : { response: JSON.stringify(structured()) }
      }) };
    });
    const result = await analyzeWithCloudflare({
      images: ['test-image'], prompt: 'classify', schema, task: 'identify'
    });
    const identification = JSON.parse(result.text);
    assert.equal(identification.evidence_origin, expectedOrigin);
    assert.equal(identification.acquisition_category, 'circuit_board');
    assert.equal(identification.object_name, 'Laptop motherboard');
    assert.equal(count, 2);
    assert.match(seen[0].prompt, /circuit board held in a hand/i);
    assert.match(seen[1].messages[0].content, /circuit_board/);
  });
}
