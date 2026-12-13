'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const base = new URL(process.env.WT_BI_CLOUDFLARE_LOCAL);
assert.equal(base.hostname, '127.0.0.1');

test('Cloudflare serves the launch cohort, search, and canonical profiles', { timeout: 30000 }, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const tab = await browser.newPage({ viewport: { width: 320, height: 800 } });
  const errors = [];
  tab.on('pageerror', error => errors.push(error.message));
  const home = await tab.goto(new URL('/business-index', base).href);
  assert.equal(home.status(), 200);
  assert.equal(home.headers()['x-robots-tag'], 'noindex, nofollow');
  assert.match(await tab.locator('main').innerText(), /3,265 listings/);
  assert.deepEqual(await tab.evaluate(() => [innerWidth, document.documentElement.scrollWidth]), [320, 320]);
  await tab.locator('input[name="q"]').fill('boulon brasserie');
  await tab.locator('select[name="state"]').selectOption('fl');
  await tab.getByRole('button', { name: 'Search', exact: true }).click();
  const result = tab.getByRole('link', { name: 'Boulon Brasserie and Bakery' });
  await result.click();
  await tab.waitForURL('**/business-index/profiles/place-*');
  assert.equal(await tab.locator('h1').innerText(), 'Boulon Brasserie and Bakery');
  assert.match(await tab.locator('link[rel="canonical"]').getAttribute('href'), /^https:\/\/directory\.ocalaassetsecurity\.com\/business-index\/profiles\/place-/);
  const structured = JSON.parse(await tab.locator('script[type="application/ld+json"]').textContent());
  assert.equal(structured[0]['@type'], 'Place');
  assert.equal(structured[1]['@type'], 'BreadcrumbList');
  assert.deepEqual(errors, []);
});

test('Cloudflare confines the scope, canonicals and gated data routes', async () => {
  const get = (path, options) => fetch(new URL(path, base), options);
  for (const path of ['/business-index', '/business-index/index', '/business-index/index.html']) {
    const alias = await get(path + '?q=tampa', { redirect: 'manual' });
    assert.equal(alias.status, 308);
    assert.equal(alias.headers.get('location'), new URL('/business-index/?q=tampa', base).href);
  }
  const sitemap = await get('/business-index/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.match(await sitemap.text(), /sitemapindex/);
  const part = await get('/business-index/sitemaps/directory-1.xml');
  assert.equal((await part.text()).match(/<loc>/g).length, 3959);
  for (const path of ['/business-index/operator.html', '/business-index/runtime/bi-api.cjs', '/api/create-checkout']) {
    assert.equal((await get(path)).status, 404);
  }
  for (const path of ['/api/v1/coverage', '/business-index/mcp', '/business-index/intake']) {
    const unavailable = await get(path);
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers.get('cache-control'), 'no-store');
  }
});

test('An approved canonical request reuses the existing data gateway', async t => {
  const origin = 'https://directory.ocalaassetsecurity.com';
  const directory = process.env.WT_BI_CLOUDFLARE_PACKAGE;
  assert.ok(directory);
  const { default: worker } = await import(pathToFileURL(path.join(directory, 'worker.mjs')).href);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    requests.push([new URL(url).pathname, JSON.parse(request.body)]);
    return Response.json(requests.length === 1 ? { profiles: 3265 } : 'pending_review');
  });
  const env = { WT_BI_PUBLIC_APPROVED: '1', WT_BI_SUPABASE_URL: 'https://bindingtest.supabase.co', WT_BI_SERVER_KEY: 'fixture-key' };
  const coverage = await worker.fetch(new Request(origin + '/api/v1/coverage'), env);
  assert.equal(coverage.status, 200);
  assert.match(coverage.headers.get('x-robots-tag'), /noindex/);
  assert.deepEqual(await coverage.json(), { profiles: 3265 });
  const slug = 'place-6076acbc-7f90-4cf0-a375-c66400fd1c8d';
  const form = new URLSearchParams({ slug, request: 'claim', email: 'local@example.test' });
  const submitted = await worker.fetch(new Request(origin + '/business-index/intake', {
    method: 'POST', body: form, headers: { Origin: origin },
  }), env);
  assert.equal(submitted.status, 303);
  assert.equal(requests[0][0], '/rest/v1/rpc/wt_bi_directory_read');
  assert.equal(requests[1][0], '/rest/v1/rpc/wt_bi_directory_feedback');
  assert.deepEqual(requests[1][1], { profile_id: slug.slice(6), kind: 'claim', email: 'local@example.test', detail: '' });
});
