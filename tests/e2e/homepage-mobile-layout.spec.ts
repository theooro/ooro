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

test('mobile hero has no sticky dead runway and contains its passenger inset', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/', { waitUntil: 'networkidle' });
  const stage = page.locator('.orbit-hero-visual');
  await expect(stage).toHaveCSS('position', 'relative');
  const dimensions = await page.evaluate(() => {
    const chapter = document.querySelector('.orbit-hero-visual-chapter')!.getBoundingClientRect();
    const stage = document.querySelector('.orbit-hero-visual')!.getBoundingClientRect();
    const card = document.querySelector('.orbit-passenger-view')!.getBoundingClientRect();
    const caption = document.querySelector('.orbit-passenger-view figcaption')!.getBoundingClientRect();
    return { chapter: chapter.height, stage: stage.height, card, caption, scrollWidth: document.documentElement.scrollWidth, viewport: innerWidth };
  });
  expect(dimensions.chapter).toBeLessThanOrEqual(dimensions.stage + 1);
  expect(dimensions.chapter).toBeLessThan(400);
  expect(dimensions.card.x).toBeGreaterThanOrEqual(0);
  expect(dimensions.card.right).toBeLessThanOrEqual(375);
  expect(dimensions.caption.bottom).toBeLessThanOrEqual(dimensions.card.bottom);
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.viewport);
  await expect(page.locator('#hardware')).toBeVisible();
  await expect(page.locator('#hardware .orbit-eyebrow')).toContainText('THE SCREEN, REIMAGINED');
});

test('feature and campaign cards stay rendered through fast scroll and viewport changes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/', { waitUntil: 'networkidle' });
  for (const viewport of [{ width: 375, height: 812 }, { width: 390, height: 844 }, { width: 1440, height: 900 }, { width: 375, height: 812 }]) {
    await page.setViewportSize(viewport);
    const h1 = await page.locator('#top h1').boundingBox();
    expect(h1!.x).toBeGreaterThanOrEqual(0);
    expect(h1!.x + h1!.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  for (const [selector, heading] of [['#features .orbit-bento-card', 'Small footprint.'], ['#campaigns .orbit-creative', 'Your next']]) {
    const card = page.locator(selector).first();
    await card.scrollIntoViewIfNeeded();
    await expect(card).toBeVisible();
    await expect(card.getByRole('heading').first()).toContainText(heading);
    const style = await card.evaluate(node => ({ opacity: getComputedStyle(node).opacity, visibility: getComputedStyle(node).visibility, background: getComputedStyle(node).backgroundColor }));
    expect(style.opacity).toBe('1');
    expect(style.visibility).toBe('visible');
    expect(style.background).not.toBe('rgba(0, 0, 0, 0)');
  }
  await expect(page.locator('.orbit-mini-cabin img')).toBeVisible();
  await expect.poll(() => page.locator('.orbit-mini-cabin img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
});
