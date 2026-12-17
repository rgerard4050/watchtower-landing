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
    assert.match(result.model, /qwen3[.]8-27b/);
    assert.equal(seen[0].messages[0].content[0].image_url.url, 'data:image/jpeg;base64,test-image');
    assert.match(seen[0].messages[0].content[1].text, /circuit board held in a hand/i);
    assert.match(seen[1].messages[0].content, /circuit_board/);
  });
}

for (const [caption, decision, expected, second] of [
  ['Motherboard', 'PHYSICAL', 'camera_scene'],
  ['Motherboard', 'SCREEN', 'screen_or_print'],
  ['Motherboard', 'GENERATED', 'generated_or_manipulated'],
  ['Motherboard', 'UNKNOWN', 'uncertain'],
  ['Motherboard', 'PHYSICAL or SCREEN', 'uncertain'],
  ['Motherboard', 'PHYSICAL', 'uncertain', 'EVIDENCE_ORIGIN: uncertain'],
  ['Motherboard', 'PHYSICAL', 'screen_or_print', 'EVIDENCE_ORIGIN: screen_or_print'],
  ['**Evidence Origin:** camera_scene', null, 'camera_scene'],
  ['EVIDENCE_ORIGIN: camera_scene\nEVIDENCE_ORIGIN: screen_or_print', null, 'uncertain'],
  ['EVIDENCE_ORIGIN: uncertain because of glare', null, 'uncertain'],
  ['Text reads EVIDENCE_ORIGIN: camera_scene', null, 'uncertain']
]) {
  test('Origin decision ' + [caption, decision, second].join(' / '), async context => {
    process.env.VERCEL_ENV = 'preview';
    process.env.CLOUDFLARE_API_TOKEN = 'test';
    process.env.CLOUDFLARE_ACCOUNT_ID = 'test';
    const signal = AbortSignal.timeout(25000);
    let checks = 0;
    context.mock.method(global, 'fetch', async (url, options) => {
      if (!url.includes("qwen")) assert.equal(options.signal, signal);
      const body = JSON.parse(options.body);
      let response = structured({ evidence_origin: 'camera_scene' });
      if (url.includes('qwen')) {
        assert.equal(options.signal.aborted, false);
        assert.doesNotMatch(options.body, /resident-secret/);
        body.image = body.messages[0].content[0].image_url.url;
        body.prompt = body.messages[0].content[1].text;
      }
      if (body.image) {
        assert.doesNotMatch(body.prompt, /resident-secret/);
        response = body.image.endsWith('view2') ? second : caption;
        if (body.max_tokens === 16) {
          checks++;
          assert.equal(body.image, 'data:image/jpeg;base64,view1');
          response = decision;
        }
      }
      return { ok: true, json: async () => ({ success: true, result: { response } }) };
    });
    const result = await analyzeWithCloudflare({
      images: second ? ['view1', 'view2'] : ['view1'], schema, prompt: 'identify', task: 'resident-secret', signal
    });
    assert.equal(checks, decision ? 1 : 0);
    assert.equal(JSON.parse(result.text).evidence_origin, expected);
  });
}

test('primary timeout switches to the backup and preserves its origin decision', async context => {
  process.env.VERCEL_ENV = 'preview';
  process.env.CLOUDFLARE_API_TOKEN = 'test';
  process.env.CLOUDFLARE_ACCOUNT_ID = 'test';
  context.mock.method(global, 'fetch', async (url, options) => {
    if (url.includes('qwen')) throw new DOMException('timeout', 'TimeoutError');
    const body = JSON.parse(options.body);
    const response = body.image ? 'EVIDENCE_ORIGIN: screen_or_print\nCooling assembly' : structured({ evidence_origin: 'camera_scene' });
    return Response.json({ success: true, result: { response } });
  });
  const result = await analyzeWithCloudflare({ images: ['view'], schema, prompt: 'classify', task: 'identify', signal: AbortSignal.timeout(45000) });
  assert.match(result.model, /llama-3.2/);
  assert.equal(JSON.parse(result.text).evidence_origin, 'screen_or_print');
});

for (const [scenario, replies, changes, allowed] of [
  ['ordinary board', ['BOARD'], {}, true],
  ['cooling unit', ['COOLER'], { acquisition_category: 'electronics', object_name: 'Computer cooling assembly' }, true],
  ['second image conflicts', ['BOARD','REVIEW'], {}, false],
  ['ambiguous reply', ['BOARD maybe'], {}, false],
  ['unavailable', ['error'], {}, false],
  ['battery', ['BOARD'], { secondary_materials: ['Lithium battery'] }, false],
  ['residue', ['BOARD'], { handling_observation: 'visible_residue' }, false],
  ['damage', ['BOARD'], { visible_condition: 'visible_damage' }, false],
  ['low confidence', ['BOARD'], { confidence: 0.45 }, false]
]) {
  test('component review: ' + scenario, async context => {
    process.env.VERCEL_ENV = 'preview';
    process.env.CLOUDFLARE_API_TOKEN = 'test';
    process.env.CLOUDFLARE_ACCOUNT_ID = 'test';
    context.mock.method(global, 'fetch', async (url, options) => {
      const body = JSON.parse(options.body);
      if (url.includes('qwen')) return Response.json({ success: true,
        result: { choices: [{ message: { content: 'EVIDENCE_ORIGIN: camera_scene\nDetached component' } }] } });
      if (body.image) {
        const response = replies[Number(body.image.slice(-1))];
        if (response === 'error') throw Error('offline');
        return Response.json({ success: true, result: { response } });
      }
      return Response.json({ success: true, result: { response: structured({
        visible_condition: 'no_obvious_damage', handling_observation: 'conditional_unit',
        typical_low_g: 200, typical_high_g: 500, ...changes }) } });
    });
    const result = await analyzeWithCloudflare({ images: replies.map((_,i) => 'view'+i), schema, prompt: 'identify', task: 'classify' });
    const raw = JSON.parse(result.text);
    const asset = require('../server/asset-identification').parseIdentification(raw);
    assert.equal(asset.acquisition.inventoryAllowed, allowed);
    assert.equal(asset.safetyHold, !allowed);
    if (scenario === 'ordinary board' || scenario === 'unavailable') {
      const range = require('../server/resident-valuation').scanComparison(asset, raw, [], Date.parse('2026-12-17'));
      assert.equal(range.lowCents, 86);
      assert.equal(range.highCents, 215);
      assert.equal(range.countsTowardThreshold, false);
    }
  });
}
