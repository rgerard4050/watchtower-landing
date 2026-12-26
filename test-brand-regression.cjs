// Sentinel brand regression test
// Verifies design tokens, shared nav, logo asset, and subpage alignment

const fs = require('fs');
const path = require('path');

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

console.log('Sentinel Brand Regression Test\n');

// 1. Design tokens in brand.css
const brandCss = readFile('assets/sentinel/brand.css');
assert(brandCss !== null, 'assets/sentinel/brand.css exists');
if (brandCss) {
  assert(brandCss.includes('--sentinel-paper'), 'brand.css defines --sentinel-paper');
  assert(brandCss.includes('--sentinel-ink'), 'brand.css defines --sentinel-ink');
  assert(brandCss.includes('--sentinel-gold'), 'brand.css defines --sentinel-gold');
  assert(brandCss.includes('--sentinel-mint'), 'brand.css defines --sentinel-mint');
  assert(brandCss.includes('--sentinel-rule'), 'brand.css defines --sentinel-rule');
  assert(brandCss.includes('--sentinel-card'), 'brand.css defines --sentinel-card');
  assert(brandCss.includes('.sentinel-brand'), 'brand.css defines .sentinel-brand');
  assert(brandCss.includes('.sentinel-nav'), 'brand.css defines .sentinel-nav');
  assert(brandCss.includes('.sentinel-nav-cta'), 'brand.css defines .sentinel-nav-cta');
}

// 2. Shared nav fragment
const brandNav = readFile('assets/sentinel/brand-nav.html');
assert(brandNav !== null, 'assets/sentinel/brand-nav.html exists');
if (brandNav) {
  assert(brandNav.includes('sentinel-brand'), 'brand-nav.html uses .sentinel-brand');
  assert(brandNav.includes('sentinel-nav'), 'brand-nav.html uses .sentinel-nav');
  assert(brandNav.includes('sentinel-logo.png'), 'brand-nav.html references sentinel-logo.png');
}

// 3. Logo asset
assert(fileExists('assets/sentinel/sentinel-logo.png'), 'assets/sentinel/sentinel-logo.png exists');

// 4. index.html includes brand.css and uses brand nav
const indexHtml = readFile('index.html');
assert(indexHtml !== null, 'index.html exists');
if (indexHtml) {
  assert(indexHtml.includes('assets/sentinel/brand.css'), 'index.html links brand.css');
  assert(indexHtml.includes('sentinel-brand'), 'index.html uses .sentinel-brand');
  assert(indexHtml.includes('sentinel-nav'), 'index.html uses .sentinel-nav');
  assert(indexHtml.includes('sentinel-logo.png'), 'index.html references sentinel-logo.png');
  assert(indexHtml.includes('Commercial + API Exchange'), 'index.html has commercial + API exchange section');
  assert(indexHtml.includes('agent-api.html'), 'index.html links to API exchange');
}

// 5. Subpages include brand.css (nav only where appropriate)
const subpages = ['learn.html', 'journal.html', 'scanner.html'];
for (const sp of subpages) {
  const content = readFile(sp);
  assert(content !== null, `${sp} exists`);
  if (content) {
    assert(content.includes('assets/sentinel/brand.css'), `${sp} links brand.css`);
    if (sp !== 'scanner.html') {
      assert(content.includes('sentinel-brand'), `${sp} uses .sentinel-brand`);
    }
  }
}

// 6. Document titles use Sentinel branding
if (indexHtml) assert(indexHtml.includes('<title>Sentinel'), 'index.html title uses Sentinel branding');
const learnHtml = readFile('learn.html');
if (learnHtml) assert(learnHtml.includes('<title>Sentinel'), 'learn.html title uses Sentinel branding');
const journalHtml = readFile('journal.html');
if (journalHtml) assert(journalHtml.includes('Sentinel</title>'), 'journal.html title uses Sentinel branding');
const scannerHtml = readFile('scanner.html');
if (scannerHtml) assert(scannerHtml.includes('<title>Sentinel'), 'scanner.html title uses Sentinel branding');
const businessHtml = readFile('business.html');
if (businessHtml) assert(businessHtml.includes('<title>Sentinel'), 'business.html title uses Sentinel branding');

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log('\nFailures:');
  errors.forEach(e => console.log(`  - ${e}`));
  process.exit(1);
}
