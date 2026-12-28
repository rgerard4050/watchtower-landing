// Sentinel brand regression test
// Verifies design tokens, shared nav, logo asset, subpage alignment,
// protected release boundaries, and absence of legacy branding.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = process.cwd();
let passed = 0;
let failed = 0;
const errors = [];

function assert(condition, message) {
  if (condition) {
    passed++;
    console.log(`  PASS: ${message}`);
  } else {
    failed++;
    errors.push(message);
    console.log(`  FAIL: ${message}`);
  }
}

function readFile(rel) {
  const full = path.join(root, rel);
  try {
    return fs.readFileSync(full, 'utf8');
  } catch (e) {
    return null;
  }
}

function fileExists(rel) {
  return fs.existsSync(path.join(root, rel));
}

function sha256(rel) {
  const full = path.join(root, rel);
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex').toUpperCase();
  } catch (e) {
    return null;
  }
}

console.log('Sentinel Brand Regression Test\n');

// ===== 1. Design tokens in brand.css =====
const brandCss = readFile('assets/sentinel/brand.css');
assert(brandCss !== null, 'assets/sentinel/brand.css exists');
if (brandCss) {
  assert(brandCss.includes('--sentinel-paper'), 'brand.css defines --sentinel-paper');
  assert(brandCss.includes('--sentinel-ink'), 'brand.css defines --sentinel-ink');
  assert(brandCss.includes('--sentinel-gold'), 'brand.css defines --sentinel-gold');
  assert(brandCss.includes('--sentinel-mint'), 'brand.css defines --sentinel-mint');
  assert(brandCss.includes('--sentinel-rule'), 'brand.css defines --sentinel-rule');
  assert(brandCss.includes('--sentinel-card'), 'brand.css defines --sentinel-card');
  assert(brandCss.includes('#060b10'), 'brand.css uses #060b10 background');
  assert(brandCss.includes('#eaf1ed'), 'brand.css uses #eaf1ed text');
  assert(brandCss.includes('.sentinel-brand'), 'brand.css defines .sentinel-brand');
  assert(brandCss.includes('.sentinel-nav'), 'brand.css defines .sentinel-nav');
  assert(brandCss.includes('.sentinel-header'), 'brand.css defines .sentinel-header');
  assert(brandCss.includes('.sentinel-footer'), 'brand.css defines .sentinel-footer');
  assert(brandCss.includes('@media'), 'brand.css has responsive media queries');
}

// ===== 2. Shared nav fragment =====
const brandNav = readFile('assets/sentinel/brand-nav.html');
assert(brandNav !== null, 'assets/sentinel/brand-nav.html exists');
if (brandNav) {
  assert(brandNav.includes('sentinel-brand'), 'brand-nav.html uses .sentinel-brand');
  assert(brandNav.includes('sentinel-nav'), 'brand-nav.html uses .sentinel-nav');
  assert(brandNav.includes('sentinel-logo.png'), 'brand-nav.html references sentinel-logo.png');
  assert(!brandNav.includes('Watchtower Protocol'), 'brand-nav.html has no Watchtower Protocol subtitle');
  assert(!brandNav.includes('enterTerminal'), 'brand-nav.html has no enterTerminal on logo');
  // Check nav order: Commercial, Business Index, Scanner, API, Journal
  const navOrder = brandNav.match(/href="([^"]+)"/g);
  assert(navOrder && navOrder.includes('href="business.html"'), 'nav has Commercial /business');
  assert(navOrder && navOrder.includes('href="https://directory.ocalaassetsecurity.com/business-index/"'), 'nav has Business Index URL');
  assert(navOrder && navOrder.includes('href="scanner.html"'), 'nav has Scanner /scanner');
  assert(navOrder && navOrder.includes('href="/agents"'), 'nav has API /agents');
  assert(navOrder && navOrder.includes('href="journal.html"'), 'nav has Journal /journal');
}

// ===== 3. Logo asset =====
assert(fileExists('assets/sentinel/sentinel-logo.png'), 'assets/sentinel/sentinel-logo.png exists');

// ===== 4. manifest.json =====
const manifest = readFile('manifest.json');
assert(manifest !== null, 'manifest.json exists');
if (manifest) {
  const m = JSON.parse(manifest);
  assert(m.name === 'Sentinel', 'manifest.json name is Sentinel');
  assert(m.short_name === 'Sentinel', 'manifest.json short_name is Sentinel');
  assert(m.name !== 'Watchtower Protocol', 'manifest.json name is not Watchtower Protocol');
  assert(m.short_name !== 'Watchtower', 'manifest.json short_name is not Watchtower');
}

// ===== 5. index.html =====
const indexHtml = readFile('index.html');
assert(indexHtml !== null, 'index.html exists');
if (indexHtml) {
  // Title and metadata
  assert(/<title>[^<]*Sentinel/.test(indexHtml), 'index.html title uses Sentinel branding');
  assert(indexHtml.includes('ocalaassetsecurity.com/'), 'index.html canonical URL uses ocalaassetsecurity.com');
  assert(indexHtml.includes('apple-mobile-web-app-title" content="Sentinel"'), 'index.html Apple title is Sentinel');
  // Front door uses the inline Ocala Heritage & Civic Slate styles shared with the Business Index
  assert(indexHtml.includes('--paper:#F6F4EF') && indexHtml.includes('--green:#1F4D3A') && indexHtml.includes('--brass:#B38A3B'), 'index.html uses Ocala Heritage palette');

  // Hero copy
  assert(indexHtml.includes('Find verified local businesses across Ocala &amp; Marion County.'), 'index.html hero introduces the Business Index');
  assert(!indexHtml.includes('Field System 000'), 'index.html has no Field System 000');
  assert(!indexHtml.includes('signupCount'), 'index.html has no join counter');
  assert(!indexHtml.includes('neighbors have already joined'), 'index.html has no neighbors joined counter');
  assert(!indexHtml.includes('WALLET CREATED'), 'index.html has no Wallet Created');
  assert(!indexHtml.includes('// WALLET CREATED'), 'index.html has no WALLET CREATED panel');

  // CTAs
  assert(indexHtml.includes('Get Your Business Verified') && indexHtml.includes('href="/business"'), 'index.html has Get Your Business Verified CTA');
  assert(indexHtml.includes('Browse the Business Index'), 'index.html has Browse the Business Index CTA');
  assert(indexHtml.includes('directory.ocalaassetsecurity.com/business-index/'), 'index.html links to canonical directory');

  // Footer
  assert(indexHtml.includes('Sentinel · Ocala, FL'), 'index.html footer reads Sentinel · Ocala, FL');
  assert(!indexHtml.includes('WATCHTOWER PROTOCOL'), 'index.html footer has no WATCHTOWER PROTOCOL');

  // Legacy terminal entry removed from the front door
  assert(!indexHtml.includes('enterTerminal'), 'index.html has no enterTerminal control');
  // Logo should NOT have enterTerminal
  const logoMatch = indexHtml.match(/<a[^>]*class="brand"[^>]*>/);
  assert(logoMatch && !logoMatch[0].includes('enterTerminal'), 'index.html logo has no enterTerminal');

  // No legacy branding
  assert(!indexHtml.includes('Watchtower Protocol'), 'index.html has no Watchtower Protocol');
  assert(!indexHtml.includes('Watchtower — Value'), 'index.html has no Watchtower og:title');
  assert(!indexHtml.includes('watchtower-landing-lime.vercel.app'), 'index.html has no watchtower-landing-lime.vercel.app assets');
}

// ===== 6. home-auth.js - no count RPC =====
const homeAuth = readFile('home-auth.js');
assert(homeAuth !== null, 'home-auth.js exists');
if (homeAuth) {
  assert(!homeAuth.includes('resident_signup_count'), 'home-auth.js has no resident_signup_count RPC');
  assert(!homeAuth.includes('signupCount'), 'home-auth.js has no signupCount reference');
}

// ===== 7. business.html =====
const businessHtml = readFile('business.html');
assert(businessHtml !== null, 'business.html exists');
if (businessHtml) {
  assert(businessHtml.includes('<title>Get Verified — Sentinel Business Index</title>'), 'business.html title is Get Verified — Sentinel Business Index');
  assert(businessHtml.includes('Verify &amp; Feature Your Business in the Sentinel Business Index'), 'business.html heading is Verify & Feature Your Business');
  assert(!businessHtml.includes('Watchtower Commercial Asset Intelligence'), 'business.html has no Watchtower Commercial Asset Intelligence');
  // No unfinished tabs/stubs
  assert(!businessHtml.includes('Not built yet'), 'business.html has no "Not built yet" stubs');
  assert(!businessHtml.includes('data-tab="redemptions"'), 'business.html has no Redemptions tab');
  assert(!businessHtml.includes('data-tab="pickups"'), 'business.html has no Pickups tab');
  assert(!businessHtml.includes('data-tab="streams"'), 'business.html has no Streams tab');
  assert(!businessHtml.includes('data-tab="marketing"'), 'business.html has no Marketing tab');
  assert(!businessHtml.includes('data-tab="support"'), 'business.html has no Support tab');
  assert(!businessHtml.includes('data-tab="billing"'), 'business.html has no Billing tab');
  // Legacy checkout markup removed entirely; payments stay closed and inquiries use the inquiry API
  assert(!/handleSubmit|checkout|stripe|Initialize Node|Provision Node|redemption/i.test(businessHtml), 'business.html has no checkout or legacy node markup');
  assert(businessHtml.includes('Online payments are not open') && businessHtml.includes('action="/api/commercial-inquiry"') && businessHtml.includes('id="inquiry"'), 'business.html keeps payments closed and posts inquiries to /api/commercial-inquiry');
}

// ===== 8. agent-api.html =====
const agentApiHtml = readFile('agent-api.html');
assert(agentApiHtml !== null, 'agent-api.html exists');
if (agentApiHtml) {
  assert(agentApiHtml.includes('<title>Sentinel API Exchange</title>'), 'agent-api.html title is Sentinel API Exchange');
  assert(agentApiHtml.includes('Structured intelligence for software and AI agents'), 'agent-api.html has structured intelligence copy');
  // No payment claims
  assert(!agentApiHtml.includes('Agents pay'), 'agent-api.html has no "Agents pay"');
  assert(!agentApiHtml.includes('PAYMENT-REQUIRED'), 'agent-api.html has no PAYMENT-REQUIRED');
  assert(!agentApiHtml.includes('HTTP 402'), 'agent-api.html has no HTTP 402 status');
  assert(!agentApiHtml.includes('x402'), 'agent-api.html has no x402 references');
  assert(!agentApiHtml.includes('WTWR'), 'agent-api.html has no WTWR references');
  assert(!agentApiHtml.includes('USDC'), 'agent-api.html has no USDC references');
  assert(!agentApiHtml.includes('tokenprice'), 'agent-api.html has no token prices');
  // No status rail
  assert(!agentApiHtml.includes('statusrail'), 'agent-api.html has no status rail');
  assert(!agentApiHtml.includes('paywall'), 'agent-api.html has no paywall');
  // No automatic POST
  assert(!agentApiHtml.includes("fetch('/api/v1/refine-data'"), 'agent-api.html has no automatic POST /api/v1/refine-data');
  // Preserve API routes
  assert(agentApiHtml.includes('/api/v1/refine-data'), 'agent-api.html preserves /api/v1/refine-data route');
  assert(agentApiHtml.includes('/api/v1/asset/value'), 'agent-api.html preserves /api/v1/asset/value route');
  assert(agentApiHtml.includes('/api/v1/procurement/matrix'), 'agent-api.html preserves /api/v1/procurement/matrix route');
  assert(agentApiHtml.includes('/api/v1/catalog'), 'agent-api.html links to catalog');
  assert(agentApiHtml.includes('/.well-known/agent.json'), 'agent-api.html links to agent card');
}

// ===== 9. scanner.html =====
const scannerHtml = readFile('scanner.html');
assert(scannerHtml !== null, 'scanner.html exists');
if (scannerHtml) {
  assert(scannerHtml.includes('<title>Sentinel Scanner</title>'), 'scanner.html title is Sentinel Scanner');
  assert(scannerHtml.includes('SENTINEL // SCANNER'), 'scanner.html header is SENTINEL // SCANNER');
  assert(!scannerHtml.includes('WATCHTOWER // SCANNER'), 'scanner.html has no WATCHTOWER // SCANNER');
}

// ===== 10. Subpages have Sentinel titles =====
const subpages = ['learn.html', 'journal.html', 'resident.html', 'pickup-photo.html', 'marketplace.html', 'marketplace-listing.html', 'boxes.html', 'app-rescue.html', 'app/index.html'];
for (const sp of subpages) {
  const content = readFile(sp);
  assert(content !== null, `${sp} exists`);
  if (content) {
    assert(/<title>[^<]*Sentinel/.test(content), `${sp} title uses Sentinel branding`);
  }
}

// ===== 11. Operations pages have Sentinel titles =====
const opsPages = [
  'operations/command.html', 'operations/control.html', 'operations/dispatch.html',
  'operations/driver.html', 'operations/jobs.html', 'operations/learning.html',
  'operations/manifest.html', 'operations/marketplace.html', 'operations/marketplace-intel.html',
  'operations/passport.html', 'operations/reconcile.html'
];
for (const op of opsPages) {
  const content = readFile(op);
  assert(content !== null, `${op} exists`);
  if (content) {
    assert(/<title>[^<]*Sentinel/.test(content), `${op} title uses Sentinel branding`);
  }
}

// Top-level operations pages
const topOps = ['operator-login.html', 'driver-board.html', 'job.html', 'console.html', 'intake.html', 'operator.html', 'operator-scanner.html', 'terminal.html', 'terminal-v2.html'];
for (const op of topOps) {
  const content = readFile(op);
  assert(content !== null, `${op} exists`);
  if (content) {
    assert(/<title>[^<]*Sentinel/.test(content), `${op} title uses Sentinel branding`);
  }
}

// ===== 12. Protected files =====
const protectedFiles = {'404.html': '367aa52a1ed9c81d0f428f776018e5e5e8996200b978ff43a5e466c218252ca5', '_headers': '86e3deab6b8855c6e926e02b0057e630c5a5f1888a2cbfe9f8ef08fc86e296bf', '_redirects': '971e872dbd177713a90acf7d386c2c89f811e94febcc64bf9a28ba80e6a21933'};
for (const [rel, expected] of Object.entries(protectedFiles)) {
  const data = fs.readFileSync(path.join(root, rel), 'binary').replace(/\r\n/g, '\n');
  assert(crypto.createHash('sha256').update(data, 'binary').digest('hex') === expected, rel + ' matches original checkout (LF normalized)');
}

const publicPages = ['index.html', 'business.html', 'agent-api.html', 'scanner.html', 'learn.html', 'journal.html', 'resident.html', 'marketplace.html', 'marketplace-listing.html', 'pickup-photo.html', 'boxes.html', 'app-rescue.html'];
for (const pg of [...publicPages, 'app/index.html', 'resident-scanner.js', 'home-auth.js', 'assets/sentinel/brand-nav.html']) {
  const source = fs.readFileSync(path.join(root, pg), 'utf8');
  const copy = source.replace(/data-watchtower-metrics|pay-wtwr\b|const wtwr =|= wtwr(?:\.toFixed| ===)/g, '');
  assert(!/\bwatchtower\b/i.test(copy), pg + ' brand');
  assert(!/\bwtwr\b/i.test(copy), pg + ' token copy');
  assert(!/Estimated WTWR|WTWR Redeemed|claim your WTWR|WTWR settlement|WTWR per|WTWR Paid|WTWR Balance|WTWR \(\$/i.test(source), pg + ' reward copy');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log('\nFailures:');
  errors.forEach(e => console.log(`  - ${e}`));
  process.exit(1);
}
