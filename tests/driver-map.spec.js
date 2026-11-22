const { test, expect } = require('@playwright/test');

test('verified Driver sees persisted bounties, Resident evidence, and Active Load', async ({ page }) => {
  await page.addInitScript(() => {
    window.__supabaseCreateClientCalls = 0;
    const query = (table) => {
      const chain = {
        select() { return chain; }, eq() { return chain; }, in() { return chain; }, order() { return chain; }, limit() { return chain; },
        maybeSingle: async () => table === 'drivers'
          ? { data: { verification_status: 'verified' }, error: null }
          : { data: null, error: null },
        then(resolve) { return Promise.resolve({ data: [], error: null }).then(resolve); },
      };
      return chain;
    };
    window.supabase = { createClient: () => {
      window.__supabaseCreateClientCalls += 1;
      return ({
      auth: { getSession: async () => ({ data: { session: { access_token: 'driver-token', user: { id: 'driver-1' } } } }) },
      from: query,
      rpc: async () => ({ error: null }),
      });
    } };
    window.L = {
      divIcon: (options) => options,
      map: (id) => ({ setView() { return this; }, invalidateSize() {}, removeLayer(marker) { marker.element?.remove(); } }),
      tileLayer: () => ({ addTo() {} }),
      marker: () => {
        const element = document.createElement('button');
        element.type = 'button';
        element.setAttribute('aria-label', 'Available bounty marker');
        return {
          element,
          addTo() { document.getElementById('map').append(element); return this; },
          on(event, handler) { if (event === 'click') element.addEventListener('click', handler); return this; },
        };
      },
    };
  });

  await page.route('**/cdn.jsdelivr.net/**', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  await page.route('**/unpkg.com/**', (route) => route.fulfill({ status: 200, contentType: route.request().url().endsWith('.css') ? 'text/css' : 'application/javascript', body: '' }));
  await page.route('**/api/resident?resource=config', (route) => route.fulfill({ json: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'anon-key' } }));
  await page.route('**/api/driver?resource=map', (route) => route.fulfill({ json: {
    bounties: [{
      jobId: 9, scanId: 'scan-9', material: 'Copper, Aluminum', estimatedDriverOfferUsd: 18.5,
      latitude: 29.1872, longitude: -82.1401, residentEvidencePreviewUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
    }],
    activeLoad: { count: 2, estimatedDriverOfferUsd: 42.25, pickups: [] },
  } }));

  await page.goto('/job.html');
  expect(await page.evaluate(() => window.__supabaseCreateClientCalls)).toBe(1);
  await expect(page.locator('#activeLoad')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Watchtower context' }).getByRole('link', { name: 'DRIVER PRIVILEGE' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('navigation', { name: 'Watchtower context' }).getByRole('link', { name: 'RESIDENT' })).toHaveAttribute('href', '/scanner.html');
  await expect(page.locator('#jobView')).toContainText('DRIVER VERIFICATION SCANNER');
  await expect(page.locator('#jobView')).toContainText('cannot add to your Resident bucket or create a personal bounty');
  await expect(page.locator('#jobView')).not.toContainText('Analyze Resident materials');
  await expect(page.locator('#activeLoadText')).toContainText('2 pickups');
  await expect(page.getByLabel('Available bounty marker')).toBeVisible();
  await page.getByLabel('Available bounty marker').click();
  await expect(page.locator('#targetSheet')).toContainText('Copper, Aluminum');
  await expect(page.locator('#targetSheet')).toContainText('$18.50');
  await expect(page.locator('#targetSheet')).toContainText('EST. DRIVER OFFER');
  await expect(page.locator('#targetSheet')).not.toContainText('Resident offer');
  await expect(page.locator('.resident-photo')).toBeVisible();
  await expect(page.getByRole('button', { name: 'CLAIM BOUNTY' })).toBeVisible();
  await expect(page.locator('body')).toHaveCSS('overflow-x', 'hidden');
});
