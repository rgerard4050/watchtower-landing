'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { analyzeWithCloudflare, MODEL } = require('../server/cloudflare-vision');
const { schema } = require('../server/asset-identification');

function preview(t, overrides = {}) {
  const config = {
    VERCEL_ENV: 'preview',
    CLOUDFLARE_API_TOKEN: 'fixture-token',
    CLOUDFLARE_ACCOUNT_ID: 'fixture-account',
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

test('Cloudflare preview adapter requires Preview and both credentials', async (t) => {
  preview(t, { VERCEL_ENV: 'production', CLOUDFLARE_API_TOKEN: undefined, CLOUDFLARE_ACCOUNT_ID: undefined });
  await assert.rejects(analyzeWithCloudflare({
    images: ['YQ=='], prompt: 'fixture', schema, task: 'fixture',
  }), { status: 503 });
});

test('Cloudflare preview adapter converts camera observations and structured output', async (t) => {
  preview(t);
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    if (calls.length === 1) return Response.json({ success: true, result: {
      response: 'EVIDENCE_ORIGIN: camera_scene\nCopper assembly.',
    } });
    return Response.json({ success: true, result: { response: JSON.stringify({
      recoverable_object: true,
      evidence_origin: 'camera_scene',
      acquisition_category: 'raw_metal',
      object_name: 'Copper assembly',
      manufacturer: null,
      model_number: null,
      product_category: null,
      assembly_state: 'assembly',
      primary_material: 'bare copper',
      secondary_materials: [],
      visible_condition: 'uncertain',
      completeness: 'pictured_assembly',
      confidence: 0.91,
      handling_observation: 'no_visible_hold',
      additional_evidence: [],
      recovery_pathway: 'material_recycling',
      recovery_alternatives: [],
      coaching_tip: 'Retake in even light.',
    }) } });
  });

  const result = await analyzeWithCloudflare({
    images: ['YQ=='], prompt: 'fixture', schema, task: 'fixture',
  });
  assert.equal(result.model, MODEL);
  assert.equal(typeof result.text, 'string');
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /llama-3\.2-11b-vision-instruct/);
  assert.match(calls[1].url, /llama-3\.3-70b-instruct-fp8-fast/);
});

test('Cloudflare preview adapter rejects provider HTTP failure', async (t) => {
  preview(t);
  t.mock.method(global, 'fetch', async () => Response.json({ success: false }, { status: 401 }));
  await assert.rejects(analyzeWithCloudflare({
    images: ['YQ=='], prompt: 'fixture', schema, task: 'fixture',
  }), { status: 502, code: 'analysis_failed' });
});

test('Cloudflare preview adapter rejects empty visual observations', async (t) => {
  preview(t);
  t.mock.method(global, 'fetch', async () => Response.json({ success: true, result: { response: '  ' } }));
  await assert.rejects(analyzeWithCloudflare({
    images: ['YQ=='], prompt: 'fixture', schema, task: 'fixture',
  }), { status: 502 });
});

test('Cloudflare preview adapter rejects invalid structured output', async (t) => {
  preview(t);
  let call = 0;
  t.mock.method(global, 'fetch', async () => {
    call += 1;
    if (call === 1) return Response.json({ success: true, result: {
      response: 'EVIDENCE_ORIGIN: uncertain',
    } });
    return Response.json({ success: true, result: { response: '{"recoverable_object":true}' } });
  });
  await assert.rejects(analyzeWithCloudflare({
    images: ['YQ=='], prompt: 'fixture', schema, task: 'fixture',
  }), { status: 502 });
});
