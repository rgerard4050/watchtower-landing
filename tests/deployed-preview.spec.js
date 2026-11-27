const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 390, height: 844 } });

test('deployed landing page explains the bucket flow and scanner requires Resident sign-in', async ({ page }) => {
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/');
  await expect(page).toHaveTitle(/Watchtower/i);
  await expect(page.getByRole('heading', { name: /One physical bucket/i })).toBeVisible();
  await expect(page.locator('.how-card')).toHaveCount(6);
  await page.locator('a[href="scanner.html"]').first().click();
  await expect(page.getByRole('heading', { name: 'Resident asset collection' })).toBeVisible();
  await expect(page.locator('#status')).toContainText('Sign in');
  expect(await page.evaluate(()=>window.isSecureContext)).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  expect(errors).toEqual([]);
});
