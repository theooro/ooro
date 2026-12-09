import { expect, test } from "@playwright/test";

const ssrRoutes = [
  { path: "/", heading: "Attention" },
  { path: "/studio", heading: "Your brand." },
  { path: "/advertising/bengaluru", heading: "OOH" },
  { path: "/ads-in/bengaluru/koramangala", heading: "Koramangala" },
];

test("homepage, studio and city pages ship metadata, semantic SSR content and parseable JSON-LD", async ({ request }) => {
  for (const { path, heading } of ssrRoutes) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    const html = await response.text();
    expect(html, `${path} main landmark`).toMatch(/<main\b/i);
    expect(html, `${path} H1`).toMatch(/<h1\b/i);
    expect(html, `${path} server content`).toContain(heading);
    expect([...html.matchAll(/<title>/gi)]).toHaveLength(1);
    expect([...html.matchAll(/name="description"/gi)]).toHaveLength(1);
    expect([...html.matchAll(/rel="canonical"/gi)]).toHaveLength(1);
    expect([...html.matchAll(/property="og:title"/gi)]).toHaveLength(1);
    expect([...html.matchAll(/name="twitter:title"/gi)]).toHaveLength(1);
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
    expect(blocks.length, `${path} JSON-LD`).toBeGreaterThan(0);
    for (const block of blocks) expect(() => JSON.parse(block[1])).not.toThrow();
  }
  const home = await (await request.get("/")).text();
  expect(home).toContain("A clear path to your campaign.");
  expect(home).toContain("Tell us your plan.");
  expect(home).toContain("Make it your own.");
  expect(home).toContain("Confirm. Then move.");
});

test("robots and sitemap index plus public partitions return valid responses", async ({ request }) => {
  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toContain("Sitemap:");
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.status()).toBe(200);
  const index = await sitemap.text();
  expect(index).toContain("<sitemapindex");
  const partitions = [...index.matchAll(/<loc>https?:\/\/[^/]+(\/sitemaps\/[^<]+)<\/loc>/g)].map(match => match[1]);
  expect(partitions.length).toBeGreaterThan(0);
  for (const path of partitions) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    expect(await response.text(), path).toContain("<urlset");
  }
});

test("rapid viewport, scroll and back navigation produce no browser errors or horizontal overflow", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/", { waitUntil: "networkidle" });
  for (const [width, height] of [[375, 812], [768, 900], [1024, 900], [1440, 900], [320, 720], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate((target) => window.scrollTo(0, target), width % 2 ? 520 : 0);
    await page.waitForTimeout(50);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px homepage overflow`).toBeLessThanOrEqual(width);
    await expect(page.locator(".orbit-hero h1")).toBeVisible();
  }
  for (const target of ["#features", "#campaigns", "#network", "#top"]) {
    await page.locator(target).scrollIntoViewIfNeeded();
    await expect(page.locator(target)).toBeVisible();
  }
  await page.goto("/studio", { waitUntil: "networkidle" });
  for (const [width, height] of [[320, 720], [375, 812], [768, 900], [1024, 900], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(50);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px studio overflow`).toBeLessThanOrEqual(width);
    await expect(page.locator(".studio-poster img")).toBeVisible();
  }
  await page.goBack({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".orbit-hero h1")).toBeVisible();
  expect(errors).toEqual([]);
});
