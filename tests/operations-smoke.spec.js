const { test, expect } = require('@playwright/test');

const operationsSurfaces = [
  { path: '/intake.html', heading: /Intake/i },
  { path: '/operations/control.html', heading: /Control Queue/i },
  { path: '/operations/dispatch.html', heading: /Dispatch/i },
  { path: '/operations/manifest.html', heading: /Manifest Intake/i },
  { path: '/operations/passport.html', heading: /Passport/i },
  { path: '/operations/marketplace.html', heading: /Marketplace/i },
];

async function installOperatorSandbox(page) {
  await page.route('**/cdn.tailwindcss.com/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/*supabase-js@2*', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `
        window.supabase = {
          createClient() {
            window.operatorClientCount = (window.operatorClientCount || 0) + 1;
            const empty = { data: [], error: null, count: 0 };
            const query = new Proxy({}, {
              get(_target, property) {
                if (property === 'then') {
                  return (resolve, reject) => Promise.resolve(empty).then(resolve, reject);
                }
                if (property === 'maybeSingle' || property === 'single') {
                  return async () => ({ data: { id: 'operator-test' }, error: null });
                }
                return () => query;
              }
            });
            return {
              auth: {
                getSession: async () => ({
                  data: { session: { access_token: 'operator-token', user: { id: 'operator-test' } } },
                  error: null
                }),
                signOut: async () => ({ error: null }),
                onAuthStateChange(callback) {
                  window.emitOperatorSession = callback;
                  return { data: { subscription: { unsubscribe() {} } } };
                }
              },
              from: () => query
            };
          }
        };
      `,
    }));
  await page.route('**/api/resident?resource=config&format=script', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.WatchtowerRuntimeConfig=Object.freeze({SUPABASE_URL:'https://stagingref.supabase.co',SUPABASE_ANON_KEY:'anon'});`,
    }));
  await page.route('**/api/marketplace**', (route) => {
    const { action } = route.request().postDataJSON() || {};
    if (action === 'authorize') return route.fulfill({ json: { operator: { id: 'operator-test', email: 'verified@example.test' } } });
    if (action === 'list') return route.fulfill({ json: { collections: [{ id: 'fixture', item_count: 16, created_at: '2026-11-25T12:00:00Z' }] } });
    if (action === 'detail') return route.fulfill({ json: {
      collectionId: 'fixture', residentId: 'resident-fixture', itemCount: 16,
      estimate: { resident_offer_usd: 41.25 }, fundingStatus: 'Not verified', items: [], events: [],
    } });
    return route.fulfill({ json: { buyers: [], listings: [], offers: [], transactions: [] } });
  });
}

test('operator lifecycle surfaces load with isolated runtime configuration', async ({ page }) => {
  await installOperatorSandbox(page);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  for (const surface of operationsSurfaces) {
    await page.goto(surface.path);
    await expect(page.getByRole('heading', { name: surface.heading }).first()).toBeVisible();
    await expect(page.locator('html')).toHaveCSS('visibility', 'visible');
    expect(await page.evaluate(() => window.WatchtowerRuntimeConfig.SUPABASE_URL))
      .toBe('https://stagingref.supabase.co');
  }

  expect(pageErrors).toEqual([]);
});

test('Operator Terminal loads a locked review with one auth client and an honest funding state', async ({ page }) => {
  await installOperatorSandbox(page);
  await page.goto('/terminal.html');
  await expect(page.getByText('verified@example.test')).toBeVisible();
  await page.getByRole('button', { name: 'Review 16 materials' }).click();
  await expect(page.getByText('Estimated Resident offer $41.25')).toBeVisible();
  await expect(page.getByText('Funding Not verified')).toBeVisible();
  await page.evaluate(() => window.emitOperatorSession('SIGNED_IN', { user: { id: 'different-user' } }));
  await expect(page.getByText('Estimated Resident offer $41.25')).toHaveCount(0);
  await expect(page.getByText('Sign in again to access Operator data.')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Cashier' }).click();
  await expect(page.getByText(/Money movement is disabled/)).toBeVisible();
  expect(await page.evaluate(() => window.operatorClientCount)).toBe(1);
});

test('Operator Valuation previews the approved amount and retries with the same request ID', async ({ page }) => {
  await installOperatorSandbox(page);
  const apply = [];
  await page.route('**/api/marketplace?resource=valuation', async (route) => {
    const body = route.request().postDataJSON();
    if (body.action === 'list') return route.fulfill({ json: { items: [{ id: 'asset-1', summary: 'Copper pipe fixture' }] } });
    if (body.action === 'preview_revaluation') return route.fulfill({ json: {
      summary: 'Copper pipe fixture', expectedVersion: 2,
      offer: { approvalId: 'approved-1', pricePerLb: 2, nonPayablePercent: 25, grade: 'Copper pipe', weightHighLb: 100,
        sourceName: 'Test Buyer', recoveryCostUsd: 10, residentHighUsd: 45, expiresAt: '2026-11-28T00:00:00Z' },
    } });
    apply.push(body);
    if (apply.length === 1) return route.fulfill({ status: 503, json: { error: 'Temporary network failure.' } });
    return route.fulfill({ json: { recorded: {} } });
  });
  await page.goto('/terminal.html');
  await page.getByRole('button', { name: 'Valuation', exact: true }).click();
  await page.getByRole('button', { name: 'Copper pipe fixture' }).click();
  await expect(page.getByText(/Estimated Resident offer \$45.00/)).toBeVisible();
  await page.getByLabel('Review reason').fill('Verified catalog grade and scale ticket.');
  const save = page.getByRole('button', { name: 'Apply reviewed valuation' });
  await save.click();
  await expect(page.getByText('Temporary network failure.')).toBeVisible();
  await save.click();
  await expect(page.getByText('Valuation recorded. Collection staging remains a separate step.')).toBeVisible();
  expect(apply).toHaveLength(2);
  expect(apply[0]).toEqual(apply[1]);
  expect(apply[1]).toMatchObject({ approvalId: 'approved-1', itemId: 'asset-1', expectedVersion: 2 });
});

test('Operator Purchasing shows private catalog history and unavailable source status', async ({ page }) => {
  await installOperatorSandbox(page);
  const revision = 'a'.repeat(64);
  await page.route('**/api/marketplace?resource=valuation', async (route) => {
    const body = route.request().postDataJSON();
    expect(route.request().headers().authorization).toBe('Bearer operator-token');
    if (body.action === 'catalog_sources') return route.fulfill({ json: { sources: [
      { id: 'cmc-orlando', facility: 'Apopka, FL', status: 'stale', observedAt: '2026-11-25T12:00:00Z', enabled: true },
      { id: 'boardsort', facility: 'Alliance, OH', status: 'permission_pending', enabled: false },
    ] } });
    if (body.action === 'catalog_history') return route.fulfill({ json: { changes: [
      { status: 'available', observed_at: '2026-11-25T12:00:00Z', added: 1, changed: 0, removed: 0, new_hash: revision },
    ] } });
    expect(body).toMatchObject({ action: 'catalog_snapshot', sourceId: 'cmc-orlando', revision });
    return route.fulfill({ json: { snapshot: { effective_on: '2026-11-25', rows: [
      { group: 'Copper', grade: 'Fixture Grade', rawPrice: '4.55/LB' },
    ] } } });
  });
  await page.goto('/terminal.html');
  await page.getByRole('button', { name: 'Purchasing', exact: true }).click();
  await expect(page.getByText('permission pending')).toBeVisible();
  await expect(page.getByText('stale', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Catalog history' }).click();
  await page.getByRole('button', { name: 'View observed catalog' }).click();
  await expect(page.getByText('Copper · Fixture Grade · 4.55/LB')).toBeVisible();
});
