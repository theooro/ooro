import { expect, test } from '@playwright/test';

test('cab passenger view renders with the screen selected', async ({ page }) => {
  test.setTimeout(90000);
  // Software WebGL in CI: frame time follows canvas size (see studio-camera-presets).
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/studio');
  await page.getByRole('button', { name: 'City cab', exact: true }).click();
  await page.getByRole('button', { name: 'Open interactive 3D' }).click();
  await expect(page.locator('.studio-viewport')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
  await page.getByRole('button', { name: 'Passenger screen', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Passenger screen', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(1000);
  await page.locator('.studio-viewport').screenshot({ path: 'tmp/cab-framing-final.png' });
  await expect(page.locator('.studio-error')).toBeEmpty();
});
