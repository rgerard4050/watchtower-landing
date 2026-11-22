const { test, expect } = require('@playwright/test');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__supabaseCreateClientCalls = 0;
    window.supabase = {
      createClient(url, key) {
        window.__supabaseCreateClientCalls += 1;
        window.__supabaseConfig = { url, key };
        return {
          auth: {
            getSession: async () => ({ data: { session: null }, error: null }),
            onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
            signInWithPassword: async (credentials) => {
              sessionStorage.setItem('watchtower-test-sign-in', JSON.stringify(credentials));
              return { data: { user: { id: 'resident-test' } }, error: null };
            },
          },
          rpc: async () => ({ data: 7, error: null }),
        };
      },
    };
  });

  await page.route('**/cdn.jsdelivr.net/**', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: '',
  }));
  await page.route('**/cdnjs.cloudflare.com/**', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: '',
  }));
  await page.route('**/fonts.googleapis.com/**', (route) => route.fulfill({
    contentType: 'text/css',
    body: '',
  }));
  await page.route('**/fonts.gstatic.com/**', (route) => route.abort());
  await page.route('**/api/resident?resource=config', (route) => route.fulfill({
    json: {
      SUPABASE_URL: 'https://staging.supabase.co',
      SUPABASE_ANON_KEY: 'publishable-test-key',
    },
  }));
  await page.route('**/resident.html', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>Resident</title><main>Resident home</main>',
  }));
});

test('home renders the established landing page without requesting raw JSX', async ({ page }) => {
  const jsxRequests = [];
  page.on('request', (request) => {
    if (/\.jsx(?:\?|$)/u.test(request.url())) jsxRequests.push(request.url());
  });

  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1 })).toContainText('Value is leaving');
  await expect(page.locator('#loginEmail')).toBeVisible();
  await expect(page.locator('a[href="scanner.html"]').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: /One physical bucket/i })).toBeVisible();
  await expect(page.locator('.how-card')).toHaveCount(6);
  await expect(page.locator('body')).toContainText('Driver verifies independently');
  await expect.poll(() => jsxRequests).toEqual([]);
  await expect.poll(() => page.evaluate(() => document.querySelectorAll('script[type="module"]').length)).toBe(0);
  await expect.poll(() => page.evaluate(() => window.__supabaseCreateClientCalls)).toBe(1);
});

test('resident sign-in submits through runtime Supabase configuration', async ({ page }) => {
  await page.goto('/');
  await page.locator('#loginEmail').fill('resident@example.test');
  await page.locator('#loginPass').fill('valid-test-password');

  await Promise.all([
    page.waitForURL('**/resident.html'),
    page.locator('button[onclick="loginUser()"]').click(),
  ]);
  await page.waitForLoadState('domcontentloaded');

  const submitted = await page.evaluate(() => (
    JSON.parse(sessionStorage.getItem('watchtower-test-sign-in'))
  ));
  expect(submitted).toEqual({
    email: 'resident@example.test',
    password: 'valid-test-password',
  });
});

test('Resident scanner navigation opens the real bucket flow and requires sign-in', async ({ page }) => {
  await page.goto('/');
  await page.locator('a[href="scanner.html"]').first().click();

  await expect(page).toHaveURL(/\/scanner\.html$/u);
  await expect(page.getByRole('heading', { name: 'Resident bucket' })).toBeVisible();
  await expect(page.locator('#status')).toContainText('Sign in');
});
