import { expect, test } from "@playwright/test";

test.use({ javaScriptEnabled: false, deviceScaleFactor: 1.75 });

for (const width of [360, 390, 412, 430]) {
  test(`the showroom poster renders from HTML at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 823 });
    const requests: string[] = [];
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (/^\/(?:showroom-\d+|ride)\.(?:webp|avif)$/.test(path)) requests.push(path);
    });
    await page.goto("/");
    await expect(page.locator("#top h1")).toBeVisible();
    const poster = page.locator("img.product-still");
    await expect(poster).toBeVisible();
    await expect(poster).toHaveAttribute("fetchpriority", "high");
    await expect.poll(() => poster.evaluate((image: HTMLImageElement) =>
      image.complete && image.naturalWidth > 0 && /\/showroom-(?:640|672|768)\.(?:webp|avif)$/.test(image.currentSrc),
    )).toBe(true);
    expect(requests).toHaveLength(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
