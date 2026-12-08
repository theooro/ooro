import { expect, test } from "@playwright/test";

for (const [width, height] of [[375, 812], [390, 844]]) {
  test(`mobile studio keeps views visible while controls scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/studio', { waitUntil: 'networkidle' });
    const stage = page.locator('.studio-sticky-stage');
    await expect(stage).toHaveCSS('position', 'sticky');
    const stageHeight = (await page.locator('.studio-viewport').boundingBox())!.height;
    expect(stageHeight).toBeCloseTo(height * .46, 0);
    await page.getByLabel('Scale', { exact: true }).scrollIntoViewIfNeeded();
    const bounds = await stage.boundingBox();
    expect(bounds!.y).toBeGreaterThanOrEqual(-1);
    expect(bounds!.y).toBeLessThanOrEqual(1);
    await expect(page.getByLabel('Scale', { exact: true })).toHaveCSS('min-height', '44px');
    const actions = page.locator('.studio-action-bar');
    await expect(actions).toHaveCSS('position', 'sticky');
    const bar = await actions.boundingBox();
    expect(bar!.y + bar!.height).toBeLessThanOrEqual(height + 1);
    expect(bar!.y).toBeGreaterThan(bounds!.y + bounds!.height);
    await expect(actions.getByRole('button', { name: 'Save PNG' })).toBeVisible();
    await expect(actions.getByRole('link', { name: /Continue to campaign brief/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `tmp/studio-mobile-stage-${width}.png` });
  });
}
