import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

for (const width of [412, 1440]) {
  test(`homepage WCAG A/AA scan at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const findings = result.violations.map(({ id, nodes }) => ({ id, targets: nodes.flatMap(node => node.target) }));
    await testInfo.attach("axe findings", { body: JSON.stringify(findings, null, 2), contentType: "application/json" });
    expect(findings).toEqual([]);
  });

  test(`field film supports keyboard dismissal and stops playback at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const trigger = page.getByRole("button", { name: /Watch OORO in motion/ });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "OORO on-ground film", includeHidden: true });
    const video = dialog.locator("video");
    await expect(dialog).toBeVisible();
    await expect(video).toHaveAttribute("playsinline", "");
    await expect(video).toHaveAttribute("controls", "");
    await video.evaluate(async (node: HTMLVideoElement) => { node.muted = true; await node.play(); });
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toBeFocused();
    expect(await video.evaluate((node: HTMLVideoElement) => node.paused && node.currentTime === 0)).toBe(true);
    await trigger.click();
    await dialog.getByRole("button", { name: "Close video" }).click();
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toBeFocused();
  });

  test(`keyboard navigation reveals the footer and retains its accessible links at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.locator("#plan a").last().focus();
    await page.keyboard.press("Tab");
    const footer = page.getByRole("contentinfo");
    await expect(footer.getByRole("link", { name: "OORO homepage" })).toBeFocused();
    await expect(footer).toBeVisible();
    const result = await new AxeBuilder({ page }).include("footer").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(result.violations).toEqual([]);
    await footer.getByRole("link", { name: "Privacy Policy" }).click();
    await expect(page).toHaveURL(/\/privacy$/);
  });
}
