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
