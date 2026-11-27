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
            getSession: async () => ({ data: { session: window.__testSession || null }, error: null }),
            getUser: async (token) => ({
              data: { user: token === 'stale-token' ? null : window.__testSession?.user || null },
              error: token === 'stale-token' ? { status: 401 } : null,
            }),
            onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
            signInWithPassword: async (credentials) => {
              sessionStorage.setItem('watchtower-test-sign-in', JSON.stringify(credentials));
              const user = { id: 'resident-test' };
              return { data: { user, session: { user, access_token: 'verified-token' } }, error: null };
            },
          },
          from() {
            return { select: () => ({ order: async () => window.__listingScenario || { error: { code: 'PGRST205' } } }) };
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
  await expect(page.getByRole('heading', { name: /Document a collection/i })).toBeVisible();
  await expect(page.locator('#signupCount')).toHaveCount(0);
  await expect(page.getByText('Powered by Base blockchain', { exact: false })).toHaveCount(0);
  await expect(page.locator('.how-card')).toHaveCount(6);
  await expect(page.locator('body')).toContainText('Lock for private review');
  await expect.poll(() => jsxRequests).toEqual([]);
  await expect.poll(() => page.evaluate(() => document.querySelectorAll('script[type="module"]').length)).toBe(0);
  await expect.poll(() => page.evaluate(() => window.__supabaseCreateClientCalls)).toBe(1);
});

test('a verified Resident gets the dashboard action without the registration form', async ({ page }) => {
  await page.addInitScript(() => {
    window.__testSession = { user: { id: 'resident-test' }, access_token: 'verified-token' };
  });
  await page.goto('/');
  await expect(page.locator('#my-dashboard')).toBeVisible();
  await expect(page.locator('#wallet-section')).toBeHidden();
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
  await expect(page.getByRole('heading', { name: 'Resident asset collection' })).toBeVisible();
  await expect(page.locator('#status')).toContainText('Sign in');
  await page.getByRole('link', { name: 'Sign in to scan' }).click();
  await expect(page).toHaveURL(/\?return=scanner#resident-sign-in$/);
  await page.locator('#loginEmail').fill('resident@example.test');
  await page.locator('#loginPass').fill('valid-test-password');
  await page.locator('button[onclick="loginUser()"]').click();
  await expect(page).toHaveURL(/\/scanner\.html$/);
});

test('commercial inquiry validates fields and retries an unavailable submission with the same ID', async ({ page }) => {
  await page.route('**/api/resident?resource=config&format=script', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: 'window.WatchtowerRuntimeConfig = { SUPABASE_URL: "https://fixture.supabase.co", SUPABASE_ANON_KEY: "fixture" };',
  }));
  const submissions = [];
  await page.route('**/api/business-inquiry', (route) => {
    if (route.request().method() === 'HEAD') return route.fulfill({ status: 204 });
    submissions.push(route.request().postDataJSON());
    return submissions.length === 1
      ? route.fulfill({ status: 503, json: { error: 'Could not save your inquiry.' } })
      : route.fulfill({ status: 202, json: { received: true } });
  });

  await page.goto('/business.html');
  const send = page.getByRole('button', { name: 'Send inquiry' });
  await send.click();
  expect(submissions).toHaveLength(0);
  await page.getByLabel('Business or property').fill('Test property');
  await page.getByLabel('Contact name', { exact: true }).first().fill('Test contact');
  await page.getByLabel('Business email', { exact: true }).fill('contact@example.test');
  await page.getByLabel('Property city or ZIP').fill('Ocala');
  await page.getByLabel('What materials or recovery needs should we review?').fill('Test material stream');
  await send.click();
  await expect(page.locator('#commercialInquiryStatus')).toHaveText('Could not save your inquiry.');
  await send.click();
  await expect(page.locator('#commercialInquiryStatus')).toContainText('Your inquiry was received');
  expect(submissions).toHaveLength(2);
  expect(submissions[1].requestId).toBe(submissions[0].requestId);
});

test('a stale browser session leaves the sign-in form available and preserves the collections return', async ({ page }) => {
  await page.addInitScript(() => {
    window.__testSession = { access_token: 'stale-token', user: { id: 'resident-test' } };
  });
  await page.goto('/?return=collections#resident-sign-in');
  await expect(page.locator('#loginEmail')).toBeVisible();
  await page.locator('#loginEmail').fill('resident@example.test');
  await page.locator('#loginPass').fill('valid-test-password');
  await page.locator('#loginButton').click();
  await expect(page).toHaveURL(/\/scanner\.html#collections$/);
});

test('public business and marketplace pages give available contact paths when staging storage is missing', async ({ page }) => {
  await page.route('**/api/resident?resource=config&format=script', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: 'window.WatchtowerRuntimeConfig = { SUPABASE_URL: "https://fixture.supabase.co", SUPABASE_ANON_KEY: "fixture" };',
  }));
  await page.route('**/api/business-inquiry', (route) => route.fulfill({ status: 503 }));
  await page.goto('/marketplace.html');
  await expect(page.getByText('Public listings are currently unavailable.', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: 'Contact Watchtower about material recovery' }).click();
  await expect(page.getByRole('link', { name: 'Email Watchtower about your materials' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send inquiry' })).toBeHidden();
});
