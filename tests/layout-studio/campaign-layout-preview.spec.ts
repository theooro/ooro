import { expect, test } from '@playwright/test';

test('campaign preview stays synced to playback layout and positions main and sponsored creatives in scheduler slots', async ({ page }) => {
  const pageErrors: string[] = [];
  const unexpectedRequests: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => {
    if (/\/api\//.test(new URL(request.url()).pathname)) unexpectedRequests.push(request.url());
  });
  await page.goto('/campaign-layout-preview');

  const canvas = page.getByTestId('campaign-screen-layout-preview');
  const playback = page.getByLabel('Campaign playback layout');
  const preview = page.getByLabel('Preview layout');
  await expect(canvas).toBeVisible();
  await expect(playback).toHaveValue('THREE_ZONE_AD_SPONSOR_QR_V1');
  await expect(preview).toHaveValue('THREE_ZONE_AD_SPONSOR_QR_V1');
  await expect(page.getByTestId('saved-playback-layout')).toContainText('THREE_ZONE_AD_SPONSOR_QR_V1');
  await expect(page.getByText('Main Ad · 65%')).toBeVisible();
  await expect(page.getByLabel('QR offer zone')).toBeVisible();
  await expect(page.getByText('Sponsored Ad · 35% × 25%')).toBeVisible();
  await expect(canvas).not.toContainText(/Map|Navigation|News ticker/);
  await expect(page.getByText('Built-in v1 requires at least 1280×720')).toBeVisible();

  const bounds = await canvas.boundingBox();
  const mainCreative = await page.getByText('Choose an image or video to preview').locator('..').boundingBox();
  expect(bounds && mainCreative).toBeTruthy();
  // CSS border adds one pixel between the canvas and the creative region.
  expect(Math.abs(mainCreative!.x - bounds!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(mainCreative!.width / bounds!.width - 0.65)).toBeLessThan(0.01);

  await page.getByLabel('Preview creative slot').selectOption('SPONSORED');
  const sponsoredCreative = await page.getByText('Choose an image or video to preview').locator('..').boundingBox();
  expect(sponsoredCreative).toBeTruthy();
  expect(Math.abs((sponsoredCreative!.x - bounds!.x) / bounds!.width - 0.65)).toBeLessThan(0.01);
  expect(Math.abs((sponsoredCreative!.y - bounds!.y) / bounds!.height - 0.75)).toBeLessThan(0.02);
  expect(Math.abs(sponsoredCreative!.width / bounds!.width - 0.35)).toBeLessThan(0.01);
  expect(Math.abs(sponsoredCreative!.height / bounds!.height - 0.25)).toBeLessThan(0.02);

  await preview.selectOption('FOUR_ZONE_V3');
  await expect(playback).toHaveValue('FOUR_ZONE_V3');
  await expect(page.getByTestId('saved-playback-layout')).toContainText('FOUR_ZONE_V3');
  await expect(canvas).toContainText('Sponsored Ad · 80% × 15%');
  await expect(canvas).toContainText('Map · fixed runtime widget');
  await expect(page.getByLabel('QR offer zone')).toBeVisible();
  expect(pageErrors).toEqual([]);
  expect(unexpectedRequests).toEqual([]);
});
