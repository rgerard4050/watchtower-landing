import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorker } from './worker.mjs';

const ORIGIN = 'https://directory.ocalaassetsecurity.com';
const SLUG = 'place-11111111-1111-1111-1111-111111111111';
const HTML = '<!doctype html><main>Existing HTML</main>';
const path = '/business-index/profiles/' + SLUG;
function setup(readProfile, extra = {}) {
  const calls = [];
  const env = {
    WT_BI_PUBLIC_APPROVED: '1', WT_BI_INDEX_APPROVED: '0',
    WT_BI_PILOT_ENABLED: '1', WT_BI_READ_MODE: 'rpc',
    WT_BI_SUPABASE_URL: 'https://example.invalid', WT_BI_SERVER_KEY: 'test',
    ASSETS: { async fetch(req) {
      calls.push(new URL(req.url).pathname);
      return new Response(HTML, { headers: { 'Content-Type': 'text/html' } });
    } }, ...extra,
  };
  return { worker: createWorker({ readProfile, timeoutMs: 20 }), env, calls };
}
test('POST and intake are 403 no-store', async () => {
  const {worker,env} = setup();
  for (const [route,method] of [['/business-index/intake','GET'],['/business-index/intake','POST'],['/business-index/claim','POST']]) {
    const res = await worker.fetch(new Request(ORIGIN+route,{method}),env);
    assert.equal(res.status,403);assert.equal(res.headers.get('Cache-Control'),'no-store');
    assert.equal(res.headers.get('X-Content-Type-Options'),'nosniff');
  }
});
test('non-profile route never invokes reader', async () => {
  let invoked=0;const {worker,env,calls}=setup(()=>{invoked++});
  const res=await worker.fetch(new Request(ORIGIN+'/business-index/locations/'+SLUG),env);
  assert.equal(res.status,200);assert.equal(invoked,0);
  assert.deepEqual(calls,['/business-index/locations/'+SLUG+'.html']);
});
test('feature flag off bypasses reader and noindexes HTML', async () => {
  let invoked=0;const {worker,env}=setup(()=>{invoked++},{WT_BI_PILOT_ENABLED:'0'});
  const res=await worker.fetch(new Request(ORIGIN+path),env);
  assert.equal(invoked,0);assert.equal(await res.text(),HTML);
  assert.equal(res.headers.get('X-Robots-Tag'),'noindex, nofollow');
  assert.equal(res.headers.get('Cache-Control'),'no-store');
});
test('timeout falls back to approved HTML', async () => {
  const {worker,env}=setup(()=>new Promise(()=>{}));
  const res=await worker.fetch(new Request(ORIGIN+path),env);
  assert.equal(res.status,200);assert.equal(await res.text(),HTML);
});
test('invalid payloads and thrown errors fall back', async () => {
  for (const payload of ['bad',null,{},[],new SyntaxError('invalid JSON')]) {
    const {worker,env}=setup(()=>payload instanceof Error ? Promise.reject(payload) : payload);
    const res=await worker.fetch(new Request(ORIGIN+path),env);
    assert.equal(res.status,200);assert.equal(await res.text(),HTML);
  }
});
test('mismatched ID/slug falls back', async () => {
  const {worker,env}=setup(()=>({id:'22222222-2222-2222-2222-222222222222',slug:SLUG}));
  const res=await worker.fetch(new Request(ORIGIN+path),env);
  assert.equal(res.status,200);assert.equal(await res.text(),HTML);
});
test('staging renderer remains disabled even with opt-in flags and verified label', async () => {
  const doc = { id: SLUG.slice(6), slug: SLUG, name: '<script>alert(1)</script>',
    canonical_url: ORIGIN + path, verification_status: 'verified', city: '<img src=x>' };
  const {worker,env} = setup(() => doc, {WT_BI_RENDER_PILOT:'1'});
  const stage = await worker.fetch(new Request('https://preview.example.test' + path),env);
  assert.equal(stage.status,200);
  assert.equal(await stage.text(),HTML);
  const live = await worker.fetch(new Request(ORIGIN + path),env);
  assert.equal(await live.text(),HTML);
});test('unreviewed staging data falls back to static', async () => {
  const {worker,env} = setup(() => ({id:SLUG.slice(6),slug:SLUG,name:'Unreviewed',
    canonical_url:ORIGIN+path,verification_status:'unreviewed'}), {WT_BI_RENDER_PILOT:'1'});
  const res = await worker.fetch(new Request('https://preview.example.test' + path),env);
  assert.equal(await res.text(),HTML);
});
test('canonical profile redirect stays 308', async () => {
  const {worker,env}=setup();
  const res=await worker.fetch(new Request(ORIGIN+path+'/'),env);
  assert.equal(res.status,308);
});
