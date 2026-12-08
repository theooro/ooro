import { expect, test } from '@playwright/test';

test('both vehicles expose each camera preset without browser errors', async ({ page }) => {
  test.setTimeout(240000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/studio');
  await page.getByRole('button', { name: 'Open interactive 3D' }).click();
  await expect(page.locator('.studio-viewport')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
  for (const vehicle of ['Auto-rickshaw', 'City cab']) {
    await page.getByRole('button', { name: vehicle, exact: true }).click();
    await expect(page.locator('.studio-viewport')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    for (const view of ['Overview', 'Passenger screen', 'Rear panel', 'Roof branding', 'Side panels']) {
      const button = page.getByRole('button', { name: view, exact: true });
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(1000);
      await page.locator('.studio-viewport').screenshot({ path: `tmp/camera-${vehicle === 'City cab' ? 'cab' : 'auto'}-${view.toLowerCase().replaceAll(' ', '-')}.png` });
    }
  }
  expect(errors).toEqual([]);
  await expect(page.locator('.studio-error')).toBeEmpty();
});
