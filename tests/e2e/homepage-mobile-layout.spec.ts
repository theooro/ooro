import { expect, test } from '@playwright/test';

for (const width of [375, 414, 1440]) test(`homepage contains visible sections during scrolling and resizing at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 414 ? 896 : width < 700 ? 812 : 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/', { waitUntil: 'networkidle' });
  for (const selector of ['#top', '#features', '#experience', '#network', '#campaigns', '#reality', '#plan']) {
    await page.locator(selector).scrollIntoViewIfNeeded();
    const overflow = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
    expect(overflow.document, selector).toBeLessThanOrEqual(overflow.viewport);
    await expect(page.locator(`${selector} h1, ${selector} h2`).first()).toBeVisible();
  }
  await page.locator('#features').scrollIntoViewIfNeeded();
  await expect(page.locator('.orbit-mini-cabin img')).toBeVisible();
  const photo = await page.locator('.orbit-mini-cabin img').evaluate((image: HTMLImageElement) => ({ loaded: image.complete && image.naturalWidth > 0, height: image.getBoundingClientRect().height }));
  expect(photo.loaded).toBe(true); expect(photo.height).toBeGreaterThan(80);
  await page.screenshot({ path: `tmp/homepage-features-${width}.png` });
  if (width < 700) {
    const label = page.locator('#features .orbit-eyebrow');
    expect(parseFloat(await label.evaluate(el => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(11);
    await page.getByRole('button', { name: 'Open navigation' }).click();
    for (const link of await page.locator('#orbit-mobile-nav a').all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
});

test('paused and resized hero keeps its poster and passenger photograph visible', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: 8 });
    Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: 8 });
  });
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.locator('.flagship-product')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
  await page.getByRole('button', { name: 'Pause ambient motion' }).click();
  await expect(page.locator('.flagship-product')).toHaveAttribute('data-state', 'paused');
  await expect(page.locator('.flagship-product-poster')).toHaveCSS('visibility', 'visible');
  for (const viewport of [{ width: 414, height: 896 }, { width: 1440, height: 900 }, { width: 375, height: 812 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.locator('.orbit-header')).toBeVisible();
    await expect(page.locator('.orbit-passenger-photo img')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});
