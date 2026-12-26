const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const { once } = require("node:events");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { test } = require("node:test");
const { chromium } = require("playwright");

if (process.env.WT_GEMINI_DIRECTORY_URL && process.env.WT_GEMINI_FOUNDER_URL) {
  test("actual workbook registry profiles are searchable while signal evidence stays in the founder console",
    { timeout: 60000 }, async t => {
      const browser = await chromium.launch({ headless: true });
      t.after(() => browser.close());
      const directory = process.env.WT_GEMINI_DIRECTORY_URL;
      const founder = process.env.WT_GEMINI_FOUNDER_URL;
      const page = await browser.newPage({ viewport: { width: 320, height: 850 } });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      assert.equal((await page.goto(directory)).headers()["x-robots-tag"], "noindex, nofollow");
      const count = page.locator("#count");
      assert.equal(await count.textContent(), "13586 profiles");
      await page.getByRole("searchbox").fill("custom window systems");
      assert.ok(Number.parseInt(await count.textContent()) >= 1);
      await page.locator("#city").selectOption("Gainesville");
      assert.equal(await count.textContent(), "0 profiles");
      await page.locator("#city").selectOption("Ocala");
      await page.getByRole("searchbox").fill("J08901");
      assert.equal(await count.textContent(), "1 profiles");
      await page.getByRole("link", { name: "CUSTOM WINDOW SYSTEMS, INC.", exact: true }).click();
      await page.waitForURL("**/fl-registry-j08901.html");
      assert.equal(await page.locator("h1").textContent(), "CUSTOM WINDOW SYSTEMS, INC.");
      assert.match(await page.getByRole("link", { name: "Open registration source" }).getAttribute("href"),
        /^https:\/\/search\.sunbiz\.org\/.*aggregateId=[a-z]+-j08901-/i);
      assert.match(await page.locator('link[rel="canonical"]').getAttribute("href"), /fl-registry-j08901$/);
      assert.equal(await page.locator('meta[name="robots"]').getAttribute("content"), "noindex,nofollow");
      assert.deepEqual(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]), [320, 320]);
      const api = page.request;
      for (const forbidden of ["/operator.html", "/intelligence.html", "/business_discovery.jsonl", "/append.sql"]) {
        assert.equal((await api.get(new URL(forbidden, directory).href)).status(), 404);
      }
      const sitemap = await (await api.get(new URL("/sitemap.xml", directory).href)).text();
      assert.equal((sitemap.match(/<loc>/g) || []).length, 13587);
      assert.ok(sitemap.includes("fl-registry-j08901") && !sitemap.includes("operator.html"));
      const robots = await (await api.get(new URL("/robots.txt", directory).href)).text();
      assert.match(robots, /Disallow: \//);

      assert.equal((await page.goto(founder)).headers()["x-robots-tag"], "noindex, nofollow");
      await page.getByRole("link", { name: "Review Gemini intake" }).click();
      assert.equal(await page.locator("#intake-count").textContent(), "150 records");
      await page.getByRole("searchbox").fill("BIZ-001");
      const active = page.locator("details:not([hidden])");
      await active.locator("summary").click();
      assert.ok(await active.getByText("Reported formation UNKNOWN", { exact: true }).isVisible());
      await page.getByRole("searchbox").fill("SIG-023");
      assert.equal(await page.locator("#intake-count").textContent(), "1 records");
      await page.locator("details:not([hidden]) summary").click();
      assert.ok(await page.getByText("Reported event date 2025-09-12", { exact: true }).isVisible());
      assert.ok(await page.getByText("Independently corroborated event date 2025-10-07", { exact: true }).isVisible());
      assert.equal((await api.post(new URL("/business-index/claim", founder).href)).status(), 404);
      assert.deepEqual(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]), [320, 320]);
      assert.deepEqual(errors, []);
    });
}

if (process.env.WT_DIRECTORY_SITE) {
test("acquired directory supports mobile search, navigation, and local owner review", { timeout: 60000 }, async t => {
  const site = process.env.WT_DIRECTORY_SITE;
  assert.ok(site, "Set WT_DIRECTORY_SITE to the rendered directory");
  const temporary = mkdtempSync(path.join(tmpdir(), "wt-directory-test-"));
  const database = path.join(temporary, "claims.db");
  const server = spawn("python", ["-B", path.join(__dirname, "local_directory.py"), site,
    "--claims-db", database, "--port", "0"], { stdio: ["ignore", "pipe", "inherit"] });
  const closed = once(server, "exit");
  t.after(async () => {
    server.kill();
    await closed;
    rmSync(temporary, { recursive: true, force: true });
  });
  const lines = readline.createInterface({ input: server.stdout });
  const [url] = await once(lines, "line");
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 850 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const response = await page.goto(url);
  assert.equal(response.status(), 200);
  assert.equal(response.headers()["x-robots-tag"], "noindex, nofollow");
  assert.equal(await page.locator("#count").textContent(), "10513 profiles");
  const shown = page.locator("[data-profile]:not([hidden])");
  assert.equal(await shown.count(), 48);
  await page.locator("#more").click();
  assert.equal(await shown.count(), 96);
  assert.deepEqual(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]), [320, 320]);
  await page.getByRole("link", { name: "Silver Springs", exact: true }).click();
  await page.waitForFunction(() => document.querySelector("#city")?.value === "Silver Springs");
  assert.equal(await page.locator("#city").inputValue(), "Silver Springs");
  assert.ok(Number.parseInt(await page.locator("#count").textContent()) < 200);
  await page.locator("#city").selectOption("Ocala");
  await page.locator("#industry").selectOption("Contractor");
  assert.ok(await shown.count() > 0);
  assert.deepEqual(await shown.evaluateAll(
    rows => [...new Set(rows.map(row => row.dataset.industry))]
  ), ["Contractor"]);
  await page.locator("#city").selectOption("");
  await page.locator("#industry").selectOption("");
  await page.getByText("Commercial research", { exact: true }).click();
  await page.getByLabel("Website follow-up candidates").check();
  assert.equal(await page.locator("#count").textContent(), "2805 profiles");
  await page.getByLabel("Website follow-up candidates").uncheck();
  await page.getByText("Free search and $9 website snapshot", { exact: true }).click();
  assert.ok(await page.getByText("Website snapshot · $9", { exact: true }).isVisible());
  await page.locator("#query").fill("Ocala Heating");
  const matched = Number.parseInt(await page.locator("#count").textContent());
  assert.ok(matched > 0 && matched < 500);
  const matchedTerms = await shown.evaluateAll(rows => rows.every(row =>
    row.dataset.search.includes("heating") && row.dataset.search.includes("ocala")
  ));
  assert.ok(matchedTerms);
  const business = shown.locator("h2 a").first();
  const name = await business.textContent();
  await business.click();
  assert.equal(await page.locator("h1").textContent(), name);
  assert.match(await page.getByRole("link", { name: "Open publisher dataset" }).getAttribute("href"),
    /^https:\/\/stac\.overturemaps\.org\//);
  await page.getByLabel("Business email").fill("acceptance@example.invalid");
  await page.getByRole("button", { name: "Request review" }).click();
  assert.equal(await page.locator("h1").textContent(), "Ownership review requested");
  await page.getByRole("link", { name: "Return to the business profile" }).click();
  await page.getByLabel("Business email").fill("acceptance@example.invalid");
  await page.getByRole("button", { name: "Request review" }).click();
  const stored = execFileSync("python", ["-B", "-c",
    "import sqlite3,sys; print(sqlite3.connect(sys.argv[1]).execute('SELECT count(*), min(status) FROM claims').fetchone())",
    database], { encoding: "utf8" }).trim();
  assert.equal(stored, "(1, 'pending_review')");
  assert.equal((await page.request.get(new URL("/claims.db", url).href)).status(), 404);
  assert.equal((await page.request.post(new URL("/business-index/claim", url).href)).status(), 403);
  assert.deepEqual(errors, []);
  if (process.env.WT_DIRECTORY_SCREENSHOT) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(url);
    await page.locator("#query").fill("heating");
    await page.screenshot({ path: process.env.WT_DIRECTORY_SCREENSHOT });
  }
});
}
