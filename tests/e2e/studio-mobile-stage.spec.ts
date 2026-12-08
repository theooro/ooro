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
