"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { boot } = require("./serve_catalog.cjs");

if (process.env.WT_BI_CANDIDATE && process.env.WT_BI_CANDIDATE_SEED) {
  test("launch catalog, PostgreSQL public contract, review forms and MCP use the same real records", { timeout: 60000 }, async t => {
    const metrics = [];
    const candidate = await boot({ site: process.env.WT_BI_CANDIDATE, seed: process.env.WT_BI_CANDIDATE_SEED,
      metrics: event => metrics.push(event) });
    t.after(() => candidate.close());
    const { origin } = candidate;
    const request = (route, options) => fetch(origin + route, options);
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 320, height: 830 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const home = await page.goto(origin + "/business-index");
    assert.equal(home.status(), 200);
    assert.equal(home.headers()["x-robots-tag"], "noindex, nofollow");
    assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'), 'index,follow');
    assert.deepEqual(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]), [320, 320]);
    await page.locator('input[name="q"]').fill("bakery in Tampa");
    await page.locator('select[name="state"]').selectOption("fl");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.waitForSelector("#matched-businesses a");
    if (process.env.WT_BI_SCREENSHOT) await page.screenshot({ path: process.env.WT_BI_SCREENSHOT });
    await page.locator("#matched-businesses a").first().click();
    await page.waitForURL("**/business-index/profiles/place-*");
    const schema = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
    assert.equal(schema[0]["@type"], "Place");
    assert.equal(schema[1]["@type"], "BreadcrumbList");
    assert.match(await page.locator('link[rel="canonical"]').getAttribute("href"), /^https:\/\/www\.ocalaassetsecurity\.com\/business-index\/profiles\/place-/);
    const apiLink = await page.getByRole("link", { name: "Machine-readable record" }).getAttribute("href");
    const profile = await (await request(apiLink)).json();
    assert.equal(profile.name, await page.locator("h1").textContent());
    assert.ok(profile.sources.some(source => source.fields.includes("county")));
    assert.equal(profile.verified_at, null);
    assert.match(profile.last_observed_at, /^2026-/);
    assert.ok(profile.phone || profile.website);
    assert.equal((await request(apiLink)).headers.get("cache-control"), "public, max-age=60, s-maxage=300, stale-while-revalidate=60");
    for (const [label, email] of [["Claim this listing", "local-claim@example.test"], ["Suggest a correction", "local-correct@example.test"]]) {
      await page.getByText(label, { exact: true }).click();
      const form = page.locator("details[open] form").last();
      await form.locator('input[type="email"]').fill(email);
      if (label.startsWith("Suggest")) await form.locator("textarea").fill("Local acceptance: verify the displayed telephone.");
      await Promise.all([page.waitForURL("**?review=submitted"), form.getByRole("button", { name: "Send for review" }).click()]);
      await page.getByRole("status").getByText("Request received.", { exact: false }).waitFor();
    }
    assert.equal((await candidate.db.query("select count(*)::int as count from business_index.directory_feedback")).rows[0].count, 2);
    const grants = await candidate.db.query("select has_table_privilege('anon','business_index.directory_feedback','select') as feedback, " +
      "has_function_privilege('anon','public.wt_bi_directory_read(text,jsonb)','execute') as rpc");
    assert.deepEqual(grants.rows[0], { feedback: false, rpc: false });

    const places = await (await request("/api/v1/businesses/search?state=FL&city=Tampa&limit=2&page=2")).json();
    assert.equal(places.items.length, 2);
    assert.equal(places.page, 2);
    assert.ok(places.items.every(item => item.city === "Tampa"));
    for (const route of ["/api/v1/locations?state=FL", "/api/v1/industries?state=FL", `${apiLink}/history`]) {
      const response = await request(route);
      assert.equal(response.status, 200);
      assert.ok((await response.json()).items.length > 0);
    }
    const commercial = await (await request("/api/v1/commercial-activity")).json();
    assert.equal(commercial.total, 0);
    const coverage = await (await request("/api/v1/coverage")).json();
    assert.equal(coverage.profiles, 3265);
    assert.equal(coverage.states, 2);
    assert.equal((await request("/api/v1/businesses/search?limit=101")).status, 400);
    assert.equal((await request("/api/v1/businesses/00000000-0000-0000-0000-000000000000")).status, 404);
    assert.equal((await request("/api/v1/coverage", { method: "POST" })).status, 405);
    assert.equal((await request("/business-index/mcp", { method: "POST", headers: { Origin: "https://example.test" } })).status, 403);
    const mcp = (method, params = {}) => request("/business-index/mcp", { method: "POST", headers: {
      "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25",
    }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then(response => response.json());
    assert.equal((await mcp("initialize", { protocolVersion: "2025-11-25" })).result.protocolVersion, "2025-11-25");
    assert.equal((await mcp("tools/list")).result.tools.length, 9);
    const evidence = await mcp("tools/call", { name: "verify_business_identity", arguments: { id: profile.id } });
    assert.equal(evidence.result.structuredContent.canonical_url, profile.canonical_url);
    const nearby = await mcp("tools/call", { name: "find_nearby_businesses", arguments: { lat: profile.latitude,
      lon: profile.longitude, km: 1, limit: 5 } });
    assert.ok(nearby.result.structuredContent.items.length > 0);
    assert.equal((await mcp("tools/call", { name: "export_private_data" })).error.code, -32602);
    assert.ok(metrics.some(value => value.channel === "mcp"));
    assert.ok(metrics.some(value => value.channel === "api"));
    assert.ok(metrics.every(value => !("q" in value) && !("email" in value)));
    const sitemap = await (await request("/business-index/sitemap.xml")).text();
    assert.match(sitemap, /<sitemapindex /);
    const part = await (await request("/business-index/sitemaps/directory-1.xml")).text();
    assert.ok(part.includes(profile.canonical_url));
    const bots = await (await request("/robots.txt")).text();
    assert.match(bots, /User-agent: GPTBot\s+Disallow: \/business-index/);
    assert.doesNotMatch(bots, /User-agent: OAI-SearchBot\s+Disallow/);
    for (const path of ["/business-index/operator.html", "/business-index/append.sql", "/business-index/seed-staging.jsonl"]) {
      assert.equal((await request(path)).status, 404);
    }
    const docs = await (await request("/business-index/openapi.json")).json();
    assert.equal(Object.keys(docs.paths).length, 7);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(origin + "/business-index/locations/fl");
    await page.getByRole("link", { name: /Hillsborough County/ }).click();
    await page.getByRole("link", { name: /^Tampa/ }).click();
    assert.match(await page.locator("h1").textContent(), /^Tampa/);
    await page.getByRole("link", { name: "Industries", exact: true }).click();
    assert.match(await page.locator("h1").textContent(), /Browse by industry/);
    assert.deepEqual(errors, []);
  });
}
