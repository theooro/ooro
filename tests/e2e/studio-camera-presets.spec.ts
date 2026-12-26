import { expect, test } from '@playwright/test';

for (const vehicle of ['Auto-rickshaw', 'City cab']) test(`${vehicle} exposes each camera preset without browser errors`, async ({ page }) => {
  test.setTimeout(90000);
  // CI has no GPU, so WebGL is rasterised in software and frame time follows canvas
  // size. A small desktop window keeps the flow inside the timeout on two cores.
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(()=>localStorage.setItem('ooro-theme','creative'));
  await page.goto('/studio');
  await page.getByRole('button', { name: 'Open interactive 3D' }).click();
  await expect(page.locator('.studio-viewport')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
  await page.getByRole('button', { name: vehicle, exact: true }).click();
  await expect(page.locator('.studio-viewport')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
  for (const view of ['Overview', 'Passenger screen', 'Rear panel', 'Roof branding', 'Side panels']) {
    const button = page.getByRole('button', { name: view, exact: true });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.studio-viewport canvas')).toBeVisible();
  }
  expect(errors).toEqual([]);
  await expect(page.locator('.studio-error')).toBeEmpty();
});
