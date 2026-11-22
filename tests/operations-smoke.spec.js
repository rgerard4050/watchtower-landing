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
                signOut: async () => ({ error: null })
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
  await page.route('**/api/marketplace**', (route) =>
    route.fulfill({ json: { buyers: [], listings: [], offers: [], transactions: [] } }));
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
