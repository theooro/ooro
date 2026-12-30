import { expect, test } from "@playwright/test";

for (const width of [390, 1440]) {
  test(`campaign carousel controls and branding link work at ${width}px`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const carousel = page.locator(".orbit-format-layout");
    const count = carousel.locator("output");
    await expect(count).toContainText("01");
    await expect(count).toContainText("02", { timeout: 18_000 });
    const pause = carousel.getByRole("button", { name: "Pause campaign format rotation" });
    await pause.focus();
    await page.keyboard.press("Enter");
    await expect(carousel.getByRole("button", { name: "Resume campaign format rotation" })).toBeFocused();
    const paused = await count.innerText();
    await page.mouse.move(0, 0);
    await page.locator("h1").click({ force: true });
    await page.waitForTimeout(8500);
    await expect(count).toHaveText(paused);
    const preview = page.getByRole("link", { name: /preview your branding/i });
    await expect(preview).toHaveAttribute("href", "/studio");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("reduced motion can be changed while the page is open", async ({ page }) => {
  test.setTimeout(45_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const count = page.locator(".orbit-format-layout output");
  await expect(count).toContainText("01");
  await page.waitForTimeout(8500);
  await expect(count).toContainText("01");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(count).toContainText("02", { timeout: 18_000 });
});
