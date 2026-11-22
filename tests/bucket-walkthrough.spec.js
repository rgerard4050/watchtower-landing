const { test, expect } = require('@playwright/test');

test('Resident acceptance, threshold lock, and separate pickup reveal a Driver bounty', async ({ page }) => {
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto('/bucket-walkthrough.html');

  await expect(page.getByRole('note')).toContainText('Nothing is sent to Watchtower APIs or saved to a database');
  await page.getByRole('button', { name: 'Use simulated photo' }).click();
  await page.getByRole('button', { name: 'Simulate scan analysis' }).click();
  await expect(page.locator('#scan-offer')).toHaveText('$24.00');
  await expect(page.locator('#offer-review')).not.toContainText('$80.00');
  await page.getByRole('button', { name: 'Accept offer and add to bucket' }).click();
  await expect(page.locator('#bucket-total')).toHaveText('$24.00');
  await expect(page.locator('#bucket-items')).not.toContainText('$24.00');
  await expect(page.getByRole('button', { name: 'Lock bucket' })).toBeDisabled();

  await page.getByRole('button', { name: 'Use simulated photo' }).click();
  await page.getByRole('button', { name: 'Simulate scan analysis' }).click();
  await expect(page.locator('#scan-offer')).toHaveText('$6.00');
  await page.getByRole('button', { name: 'Accept offer and add to bucket' }).click();
  await expect(page.locator('#bucket-total')).toHaveText('$30.00');
  await page.getByRole('button', { name: 'Lock bucket' }).click();
  await expect(page.locator('#bucket-status')).toContainText('LOCKED');
  await expect(page.locator('#pickup-proof')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Place bounty on Driver map' })).toBeDisabled();
  await page.getByRole('button', { name: 'DRIVER', exact: true }).click();
  await expect(page.locator('#bounty-card')).toBeHidden();
  await page.getByRole('button', { name: 'RESIDENT' }).click();
  await page.getByRole('button', { name: 'Use simulated final photo' }).click();
  await expect(page.getByRole('button', { name: 'Simulate GPS stamp (8m accuracy)' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Place bounty on Driver map' })).toBeDisabled();
  await page.getByRole('button', { name: 'Simulate GPS stamp (8m accuracy)' }).click();
  await expect(page.getByRole('button', { name: 'Place bounty on Driver map' })).toBeEnabled();
  await page.getByRole('button', { name: 'Place bounty on Driver map' }).click();
  await expect(page.locator('#bucket-total')).toHaveText('$0.00');
  await expect(page.locator('#posted-message')).toContainText('fresh private bucket is ready');

  await page.getByRole('button', { name: 'DRIVER' }).click();
  await expect(page.locator('#bounty-card')).toBeVisible();
  await expect(page.locator('#driver-offer')).toHaveText('Simulated Driver pickup offer: $8.00');
  await expect(page.locator('#driver-view')).not.toContainText('$30.00');
  await page.getByRole('button', { name: 'Arrive at pickup' }).click();
  await page.getByRole('button', { name: 'Use simulated evidence' }).click();
  await page.getByRole('button', { name: 'Verify pickup' }).click();
  await expect(page.locator('#active-load')).toBeVisible();
  await page.getByRole('button', { name: 'Return to Driver map' }).click();
  await expect(page.locator('#bounty-card')).toBeVisible();
  await expect(page.locator('#active-load')).toBeHidden();

  expect(requests.some((url) => /\/api\/|supabase/i.test(url))).toBe(false);
});

test('accepted additions have no scan-count ceiling or bucket offer cap', async ({ page }) => {
  await page.goto('/bucket-walkthrough.html');

  for (let scan = 0; scan < 10; scan += 1) {
    await page.getByRole('button', { name: 'Use simulated photo' }).click();
    await page.getByRole('button', { name: 'Simulate scan analysis' }).click();
    await page.getByRole('button', { name: 'Accept offer and add to bucket' }).click();
  }

  await expect(page.locator('#bucket-count')).toHaveText('10 accepted additions');
  await expect(page.locator('#bucket-total')).toHaveText('$122.00');
  await expect(page.getByRole('button', { name: 'Use simulated photo' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Lock bucket' })).toBeEnabled();
});
