const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests',
  testMatch: ['home-page.spec.js', 'canonical-scanner.spec.js', 'driver-map.spec.js', 'bucket-walkthrough.spec.js', 'operations-smoke.spec.js', 'seo-acceptance.spec.js'],
  outputDir: 'node_modules/.cache/playwright-test-results',
  fullyParallel: false,
  workers: 1,
  reporter: 'line',
  projects: [
    { name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1440, height: 900 } } },
    { name: 'tablet', use: { browserName: 'chromium', viewport: { width: 834, height: 1112 } } },
    { name: 'mobile', use: { browserName: 'chromium', viewport: { width: 390, height: 844 } } },
  ],
  use: {
    baseURL: 'http://127.0.0.1:4174',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'set SCANNER_TEST_PORT=4174&& node tests/static-server.js',
    url: 'http://127.0.0.1:4174/scanner.html',
    reuseExistingServer: false,
    timeout: 10_000,
  },
});
