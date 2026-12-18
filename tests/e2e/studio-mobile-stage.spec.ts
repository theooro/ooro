import { expect, test } from "@playwright/test";

for (const [width, height] of [[375, 812], [390, 844]]) {
  test(`mobile studio keeps views visible while controls scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/studio', { waitUntil: 'networkidle' });
    const stage = page.locator('.studio-sticky-stage');
    await expect(stage).toHaveCSS('position', 'sticky');
    const stageHeight = (await page.locator('.studio-viewport').boundingBox())!.height;
    expect(stageHeight).toBeCloseTo(Math.max(190, Math.min(240, height * .27)), 0);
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
    expect(bounds!.height).toBeLessThanOrEqual(height * .42);
    expect(bar!.height).toBeLessThanOrEqual(height * .10);
    expect(bar!.y - (bounds!.y + bounds!.height)).toBeGreaterThanOrEqual(height * .48);
    await page.locator(".studio-view-dock").getByRole("button", { name: "Side panels" }).scrollIntoViewIfNeeded();
    const lastTab = await page.locator(".studio-view-dock").getByRole("button", { name: "Side panels" }).boundingBox();
    expect(lastTab!.x + lastTab!.width).toBeLessThanOrEqual(width + 1);
    const dock = await page.locator(".studio-view-dock").evaluate(node => ({ scrollWidth: node.scrollWidth, clientWidth: node.clientWidth }));
    expect(dock.scrollWidth).toBeLessThanOrEqual(dock.clientWidth + 1);
    await expect(page.locator(".studio-view-dock button[aria-label='Side panels'] .studio-view-label-short")).toHaveText("Sides");
    await page.locator(".studio-controls .studio-hint").last().scrollIntoViewIfNeeded();
    const note = await page.locator(".studio-controls .studio-hint").last().boundingBox();
    const visibleStage = await stage.boundingBox();
    const visibleBar = await actions.boundingBox();
    expect(note!.y).toBeGreaterThanOrEqual(visibleStage!.y + visibleStage!.height - 1);
    expect(note!.y + note!.height).toBeLessThanOrEqual(visibleBar!.y + 1);
    await page.locator(".studio-explainer h2").scrollIntoViewIfNeeded();
    const chapter = await page.locator(".studio-explainer h2").boundingBox();
    const stageEnd = await stage.boundingBox();
    const barEnd = await actions.boundingBox();
    expect(stageEnd!.y + stageEnd!.height).toBeLessThanOrEqual(chapter!.y + 1);
    expect(barEnd!.y + barEnd!.height).toBeLessThanOrEqual(chapter!.y + 1);
    await expect(actions.getByRole('button', { name: 'Save PNG' })).toBeVisible();
    await expect(actions.getByRole('link', { name: /Continue to campaign brief/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `tmp/studio-mobile-stage-${width}.png` });
  });
}

test('studio stage and poster stay inside the viewport through narrow, tablet and desktop resizes', async ({ page }) => {
  await page.goto('/studio', { waitUntil: 'networkidle' });
  const stage = page.locator('.studio-viewport');
  const poster = page.locator('.studio-poster img');
  for (const [width, height] of [[320, 720], [360, 780], [699, 900], [700, 900], [767, 900], [768, 900], [820, 900], [1024, 900], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(50);
    const bounds = await stage.boundingBox();
    expect(bounds, `stage at ${width}px`).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(-1);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(poster).toBeVisible();
    expect(await poster.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
  }
});
