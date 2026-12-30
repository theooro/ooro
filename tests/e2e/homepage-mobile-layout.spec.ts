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

test('pausing motion and resizing preserve the selected passenger view', async ({page}) => {
  await page.goto('/');
  await page.getByRole('button',{name:'Pause ambient motion'}).click();
  await page.locator('.ad-proof').click();
  for (const width of [375,414,1440]) {
    await page.setViewportSize({width,height:900});
    await expect(page.locator('.vehicle-window .passenger-still')).toBeVisible();
    await expect(page.locator('.vehicle-window .passenger-still canvas')).toBeVisible();
    await expect(page.locator('#features .orbit-mini-cabin img')).toBeVisible();
  }
});

test('mobile showroom contains all camera and campaign controls above the hero footer', async ({page}) => {
  await page.setViewportSize({width:375,height:812});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/');
  await expect(page.locator('.orbit-hero-visual')).toHaveCSS('position','relative');
  await expect(page.locator('.orbit-hero-visual .ad-proof')).toBeVisible();
  await expect(page.locator('.orbit-hero-bottom')).toBeVisible();
  const controls=await page.locator('.orbit-hero-visual .ad-proof').boundingBox();
  const footer=await page.locator('.orbit-hero-bottom').boundingBox();
  expect(controls!.y+controls!.height).toBeLessThanOrEqual(footer!.y);
  await expect(page.locator('.vehicle-window .product-still')).toBeVisible();
});

test('feature and campaign cards stay rendered through fast scroll and viewport changes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/', { waitUntil: 'networkidle' });
  for (const viewport of [
    { width: 320, height: 720 }, { width: 360, height: 780 }, { width: 375, height: 812 },
    { width: 390, height: 844 }, { width: 414, height: 896 }, { width: 699, height: 900 },
    { width: 700, height: 900 }, { width: 767, height: 900 }, { width: 768, height: 900 },
    { width: 820, height: 900 }, { width: 1024, height: 900 }, { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    const h1 = await page.locator('#top h1').boundingBox();
    expect(h1!.x).toBeGreaterThanOrEqual(0);
    expect(h1!.x + h1!.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  for (const [selector, heading] of [['#features .orbit-bento-card', 'Small footprint.'], ['#campaigns .portfolio-piece a', 'MORNING DEPT.']]) {
    const card = page.locator(selector).first();
    await card.scrollIntoViewIfNeeded();
    await expect(card).toBeVisible();
    await expect(card.locator('h3, strong').first()).toContainText(heading);
    const style = await card.evaluate(node => ({ opacity: getComputedStyle(node).opacity, visibility: getComputedStyle(node).visibility, background: getComputedStyle(node).backgroundColor, border: getComputedStyle(node).borderBottomColor }));
    expect(style.opacity).toBe('1');
    expect(style.visibility).toBe('visible');
    expect(style.background !== 'rgba(0, 0, 0, 0)' || style.border !== 'rgba(0, 0, 0, 0)').toBe(true);
  }
  await expect(page.locator('.orbit-mini-cabin img')).toBeVisible();
  await expect.poll(() => page.locator('.orbit-mini-cabin img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
});

test('scrolling past the mobile showroom preserves the selected camera', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  const installation=page.locator('.view-row button').nth(3);
  await installation.click();
  await page.locator('#hardware').scrollIntoViewIfNeeded();
  await page.locator('.vehicle-window').scrollIntoViewIfNeeded();
  await expect(installation).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.vehicle-window .cabin-detail canvas')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('campaign workflow and format panels remain structured, legible cards', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto('/', { waitUntil: 'networkidle' });
  const steps = page.locator('.orbit-process-grid article');
  await expect(steps).toHaveCount(3);
  for (let index = 0; index < 3; index++) {
    const step = steps.nth(index);
    await expect(step.locator(':scope > span')).toHaveText(`0${index + 1}`);
    const style = await step.evaluate(node => ({ radius: getComputedStyle(node).borderRadius, opacity: getComputedStyle(node).opacity }));
    expect(parseFloat(style.radius)).toBeGreaterThan(0);
    expect(style.opacity).toBe('1');
  }
  const format = page.locator('.orbit-format-layout');
  await expect(format.locator('.orbit-format-preview')).toBeVisible();
  await expect(format.locator('.orbit-format-info .orbit-text-link')).toHaveCSS('min-height', '44px');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('placement cards share campaign and coverage actions and the moving road pauses offscreen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/', { waitUntil: 'networkidle' });
  const cards = page.locator('.orbit-placement-card');
  await expect(cards).toHaveCount(3);
  for (const card of await cards.all()) {
    await expect(card.locator('h4')).toBeVisible();
    await expect(card.locator('p')).toBeVisible();
  }
  const actions = page.locator('#campaigns .orbit-placement-actions a');
  await expect(actions).toHaveCount(2);
  await expect(actions.first()).toHaveAttribute('href', '/advertise');
  await expect(actions.last()).toHaveAttribute('href', '/coverage');
  const road = page.locator('.orbit-road-section');
  await road.scrollIntoViewIfNeeded();
  await expect(road.getByRole('heading', { name: /Always moving/ })).toBeVisible();
  const auto = road.locator('.city-auto');
  const position = () => auto.evaluate(el => el.getBoundingClientRect().left);
  const start = await position();
  await expect.poll(position).toBeGreaterThan(start + 2);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(auto).not.toBeInViewport();
  await page.waitForTimeout(150);
  const paused = await position();
  await page.waitForTimeout(300);
  expect(await position()).toBe(paused);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
