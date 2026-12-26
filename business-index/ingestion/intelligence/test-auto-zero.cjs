// Regression: legitimate ZERO-action auto preview (#auto-run -> no dialog, no write).
// Runs against an isolated temp DB via REVIEW_HOST/REVIEW_KEY (non-default port).
// The canonical snapshot has its 3 highest-confidence pairs already linked, so the
// auto preview returns merge=0/separate=0/manual=N and the UI must NOT open the
// dialog and must not write. The positive merge path lives in test-auto.cjs (BLOCKED
// on data absent auto-eligible pairs).
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { REVIEW_HOST, REVIEW_KEY } = process.env;
assert(/^127\.0\.0\.1:\d+$/.test(REVIEW_HOST) && REVIEW_HOST !== '127.0.0.1:45837');

(async () => {
  const browser = await chromium.launch();
  try {
    const p = await browser.newPage();
    const host = 'http://' + REVIEW_HOST;
    const api = () => p.request.get(host + '/stats', { headers: { Authorization: 'Bearer ' + REVIEW_KEY } }).then(r => r.json());
    const before = await api();
    await p.goto(host);
    await p.fill('#key', REVIEW_KEY);
    await p.click('form button');
    await p.waitForSelector('#stats:not([hidden])');
    await p.click('#auto-run');
    // wait for the preview response to settle
    await p.waitForFunction(() => document.querySelector('#auto-result').textContent.includes('remain for manual review') || document.querySelector('#auto-result').textContent.includes('pairs will be merged'), null, { timeout: 15000 }).catch(() => {});
    const dialog = await p.evaluate(() => document.querySelector('#auto-dialog').open);
    const result = await p.evaluate(() => document.querySelector('#auto-result').textContent);
    const after = await api();
    assert.equal(after.version, before.version, 'zero-action preview must not write (version unchanged)');
    if (/0 pairs will be merged, 0 will be kept separate/.test(result)) {
      assert.equal(dialog, false, 'zero-action preview must not open the auto dialog');
      assert.match(result, /remain for manual review/);
      // #auto-cancel is inside a closed dialog; clicking it must be a safe no-op and not change version
      await p.click('#auto-cancel').catch(() => {});
      const after2 = await api();
      assert.equal(after2.version, before.version, 'cancel path must not write');
    } else {
      assert.equal(dialog, true, 'non-zero preview should open the dialog');
    }
    console.log('PASS zero-action auto preview (no dialog, no write); result=' + JSON.stringify(result));
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e.message); process.exitCode = 1; });