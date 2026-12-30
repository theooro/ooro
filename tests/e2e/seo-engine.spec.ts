import { expect, test } from "@playwright/test";
import { cities, getCity, getLocalities, localities, localityPath } from "../../src/data/seo/locations-registry";
import { formats, founders, industries } from "../../src/data/seo/catalog";
import { localityGuide } from "../../src/data/seo/locality-guides";
import { locationQuality } from "../../src/lib/seo/quality-gate";
import { estimatedPixels, seoMetadata } from "../../src/lib/seo/metadata-engine";
import { seoRedirects } from "../../src/lib/seo/redirects";
import { calculatePlanning } from "../../src/lib/seo/estimator";
import { organizationGraph, pageGraph, serializeJsonLd } from "../../src/lib/seo/schema-factory";
import { indexablePaths, sitemapEntries, sitemapPartitions } from "../../src/lib/seo/sitemaps";
import { authorizedPublication, notifyPublication, publicationPaths, publicationSchema } from "../../src/lib/seo/instant-indexer";

test("registry is complete, resolvable and has no dangling locality links", () => {
  expect(cities.map(city => city.slug)).toEqual(["bengaluru", "chennai", "hyderabad", "mumbai", "pune", "delhi-ncr"]);
  expect(getLocalities("bengaluru")).toHaveLength(16);
  expect(getLocalities("chennai")).toHaveLength(10);
  expect(getLocalities("hyderabad")).toHaveLength(7);
  expect(getCity("bangalore")?.slug).toBe("bengaluru");
  expect(new Set(localities.map(localityPath)).size).toBe(localities.length);
  for (const area of localities) {
    expect(area.recommendedUseCases.length).toBeGreaterThan(0);
    for (const nearby of area.nearbyLocalitySlugs) expect(getLocalities(area.citySlug).some(candidate => candidate.slug === nearby)).toBeTruthy();
  }
  expect(new Set(localities.map(area => area.commuterProfile)).size).toBe(localities.length);
});

test("quality gate separates rich waitlist guides from unready expansion and empty records", () => {
  for (const slug of ["bengaluru", "chennai", "hyderabad", "mumbai"]) {
    const city = getCity(slug)!;
    expect(locationQuality(city).index, slug).toBe(slug !== "mumbai");
    // Waitlist localities are published only once they carry their own guide.
    for (const area of getLocalities(slug)) expect(locationQuality(city, area).index, `${slug}/${area.slug}`).toBe(slug === "bengaluru" || Boolean(localityGuide(slug, area.slug)));
  }
  for (const slug of ["pune", "delhi-ncr"]) expect(locationQuality(getCity(slug)!).index).toBe(false);
  expect(locationQuality(getCity("bengaluru")!, { ...localities[0], commuterProfile: "" }).index).toBe(false);
  expect(locationQuality({ ...getCity("bengaluru")!, inventoryEvidence: null }).index).toBe(false);
});

test("metadata budgets and brand suffix hold across the registry and long names", () => {
  for (const title of ["W".repeat(500), ...localities.map(area => `Ads in ${area.name}, ${getCity(area.citySlug)!.name} — Auto & Cab Digital Screens`), ...founders.map(person => `${person.name} — ${person.role}`), ...formats.map(item => item.name), ...industries.map(item => item.name)]) {
    const metadata = seoMetadata("/advertising/bengaluru", title, "Long description ".repeat(30));
    const renderedTitle = (metadata.title as { absolute: string }).absolute;
    expect(estimatedPixels(renderedTitle, "title")).toBeLessThanOrEqual(580);
    expect(renderedTitle).toMatch(/\| OORO$/);
    expect(estimatedPixels(metadata.description!, "description")).toBeLessThanOrEqual(920);
    expect(metadata.alternates?.canonical).toBe("https://theooro.com/advertising/bengaluru");
  }
});

test("schema links founders to the organization without inventing profiles or offers", () => {
  const graph = organizationGraph();
  expect(graph.filter(node => node["@type"] === "Person")).toHaveLength(3);
  expect(serializeJsonLd(graph)).not.toContain("foundingDate");
  expect(serializeJsonLd(graph)).not.toContain("aggregateRating");
  expect(serializeJsonLd({ name: "</script><script>alert(1)</script>" })).not.toContain("<");
  const city = getCity("chennai")!;
  const waiting = pageGraph({ path: "/advertising/chennai", title: "Chennai", description: "Waitlist", crumbs: [], city, service: true });
  expect(waiting["@graph"].some(node => node["@type"] === "Service")).toBe(false);
});

test("sitemaps contain only canonical, unique and eligible pages", () => {
  const entries = sitemapPartitions.flatMap(sitemapEntries);
  expect(new Set(entries.map(entry => entry.path)).size).toBe(entries.length);
  expect(indexablePaths().has("/ads-in/bengaluru/madiwala")).toBe(true);
  expect(indexablePaths().has("/advertising/chennai")).toBe(true);
  expect(indexablePaths().has("/advertising/pune")).toBe(false);
  expect(entries.some(entry => entry.path.includes("bangalore/"))).toBe(false);
  expect(entries.some(entry => entry.path.startsWith("/admin"))).toBe(false);
  for (const entry of entries) if (entry.lastmod) expect(entry.lastmod).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

test("estimator uses published assumptions and bounds invalid input", () => {
  expect(calculatePlanning({ screens: 10, days: 14, budget: 5000 })).toMatchObject({ screenDays: 140, modelledOpportunities: 3360 });
  expect(calculatePlanning({ screens: Infinity, days: -5, budget: NaN })).toMatchObject({ screens: 1, days: 1, budget: 500 });
  expect(calculatePlanning({ screens: 50000, days: 9999, budget: 90000000 })).toMatchObject({ screens: 1000, days: 365, budget: 10000000 });
});

test("publication validates authentication, canonicalization, and indexation eligibility", () => {
  const secret = "test-only-not-a-deployment-secret-12345";
  expect(authorizedPublication(`Bearer ${secret}`, secret)).toBe(true);
  expect(authorizedPublication(`Bearer ${secret}x`, secret)).toBe(false);
  expect(authorizedPublication(`Bearer ${secret}`, undefined)).toBe(false);
  expect(publicationPaths({ kind: "location", city: "bangalore", locality: "madiwala" })).toEqual(["/advertising/bengaluru", "/ads-in/bengaluru/madiwala"]);
  expect(() => publicationPaths({ kind: "location", city: "pune" })).toThrow();
  expect(() => publicationPaths({ kind: "location", city: "bengaluru", locality: "not-real" })).toThrow();
  expect(publicationSchema.safeParse({ kind: "location", city: "bengaluru", status: "ACTIVE_PILOT" }).success).toBe(false);
});

test("IndexNow submits allowlisted URLs only and propagates rejection for caller retry", async () => {
  const previous = { enabled: process.env.SEO_INDEXNOW_ENABLED, key: process.env.INDEXNOW_KEY };
  process.env.SEO_INDEXNOW_ENABLED = "true"; process.env.INDEXNOW_KEY = "local-unit-test-key-123456";
  const requests: { url: string; body: unknown }[] = [];
  const stub: typeof fetch = async (input, init) => { requests.push({ url: String(input), body: JSON.parse(String(init?.body)) }); return new Response(null, { status: 202 }); };
  try {
    expect(await notifyPublication(["/field-journal"], stub)).toEqual({ indexNow: "key-verification-pending", google: "sitemap-discovery-only" });
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("https://api.indexnow.org/indexnow");
    expect(requests[0].body).toMatchObject({ host: "theooro.com", keyLocation: "https://theooro.com/indexnow-key.txt", urlList: ["https://theooro.com/field-journal"] });
    await expect(notifyPublication(["https://attacker.example/"], stub)).rejects.toThrow();
    await expect(notifyPublication(["/admin"], stub)).rejects.toThrow();
    await expect(notifyPublication(["/field-journal"], async () => new Response(null, { status: 429 }))).rejects.toThrow("429");
    expect(requests).toHaveLength(1);
  } finally { if (previous.enabled === undefined) delete process.env.SEO_INDEXNOW_ENABLED; else process.env.SEO_INDEXNOW_ENABLED = previous.enabled; if (previous.key === undefined) delete process.env.INDEXNOW_KEY; else process.env.INDEXNOW_KEY = previous.key; }
});

test("locality SSR has one H1, canonical, useful links, FAQs and honest disclosure", async ({ page }) => {
  await page.goto("/ads-in/bengaluru/madiwala");
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator("h1")).toHaveText("Ads in Madiwala, Bengaluru");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://theooro.com/ads-in/bengaluru/madiwala");
  await expect(page.getByRole("note")).toContainText("Preferred areas are not guaranteed routes");
  await expect(page.getByRole("heading", { name: "Useful brief inputs" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Preferred locality", exact: true })).toHaveValue("madiwala");
  await expect(page.getByRole("link", { name: "Koramangala", exact: true })).toHaveAttribute("href", "/ads-in/bengaluru/koramangala");
  await page.getByText("Can I guarantee a route through Madiwala?", { exact: true }).click();
  await expect(page.locator("details[open]")).toContainText("Madiwala Market");
  const graphs = await page.locator('script[type="application/ld+json"]').allTextContents();
  expect(graphs.some(text => JSON.parse(text)["@graph"]?.some((node: Record<string, unknown>) => node["@type"] === "FAQPage"))).toBe(true);
});

test("waitlist status and noindex gates are reflected in HTTP pages", async ({ request }) => {
  const waitlist = await request.get("/advertising/chennai");
  expect(waitlist.ok()).toBe(true);
  expect(await waitlist.text()).toContain("no active inventory");
  expect(await waitlist.text()).toContain('content="index, follow"');
  const expansion = await request.get("/ads-in/pune/baner");
  expect(await expansion.text()).toContain('content="noindex, follow"');
  expect((await request.get("/ads-in/bengaluru/not-a-place")).status()).toBe(404);
});

for (const [alias, canonical] of [["/advertising/bangalore", "/advertising/bengaluru"], ["/ooh-advertising/chennai", "/advertising/chennai"], ["/advertise/bangalore/koramangala", "/ads-in/bengaluru/koramangala"], ["/formats/in-cab-screens", "/formats/in-cab-screen-advertising"], ["/solutions/food-and-beverage", "/industries/restaurants-and-cafes"]]) {
  test(`permanent canonical redirect: ${alias}`, async ({ request }) => { const response = await request.get(alias, { maxRedirects: 0 }); expect(response.status()).toBe(308); expect(response.headers().location).toBe(canonical); });
}

test("estimator state transfers to a validated brief and the existing planner", async ({ page }) => {
  await page.route("**/api/geocode/search?**", route => route.fulfill({ json: { data: [] } }));
  await page.route("**/api/campaigns/forecast", route => route.fulfill({ json: { estimatedImpressionsLow: 100, estimatedImpressionsHigh: 200, campaignDays: 14, availability: "LIMITED", confidence: "Planning estimate" } }));
  await page.goto("/tools/dooh-cost-calculator?city=bengaluru&area=koramangala");
  await page.getByLabel("Hypothetical screens").fill("5"); await page.getByLabel("Campaign days", { exact: true }).fill("10");
  await expect(page.getByText("1,200", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Build this campaign brief" }).click();
  await expect(page.getByText("5 screens for 10 days", { exact: true })).toBeVisible();
  await expect(page.getByRole("definition").filter({ hasText: "Koramangala" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Preferred Bengaluru areas" })).toHaveValue("Koramangala");
  await page.getByRole("link", { name: "Continue to campaign planner" }).click();
  await expect(page.getByLabel("Target area (optional)")).toHaveValue("Koramangala");
});

test("expansion briefs collect interest without a booking CTA", async ({ page }) => {
  await page.goto("/tools/campaign-brief-builder?city=chennai&area=t-nagar");
  await expect(page.getByRole("link", { name: "Email expansion interest" })).toHaveAttribute("href", /^mailto:jay@theooro.com/);
  await expect(page.getByRole("link", { name: "Continue to campaign planner" })).toHaveCount(0);
});

test("discovery routes return valid content and protect the webhook", async ({ request }) => {
  const sitemap = await request.get("/sitemap.xml"); expect(sitemap.headers()["content-type"]).toContain("application/xml");
  expect(await sitemap.text()).toContain("<sitemapindex");
  for (const part of sitemapPartitions) { const response = await request.get(`/sitemaps/${part}.xml`); expect(response.ok()).toBe(true); expect(await response.text()).toContain("<urlset"); }
  const invalidPartition = await request.get("/sitemaps/private.xml"); expect(invalidPartition.status()).toBe(404);
  const robots = await request.get("/robots.txt"); expect(await robots.text()).toContain("Disallow: /api/"); expect(await robots.text()).toContain("Sitemap: https://theooro.com/sitemap.xml");
  const llms = await request.get("/llms.txt"); expect(await llms.text()).toContain("not a rate, quote or screen reservation");
  const rejected = await request.post("/api/seo/publish", { data: { kind: "journal" } }); expect([401, 503]).toContain(rejected.status());
});

for (const width of [360, 1440]) test(`new SEO pages remain usable at ${width}px with reduced motion`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 }); await page.emulateMedia({ reducedMotion: "reduce" });
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  for (const path of ["/advertising/bengaluru", "/ads-in/chennai/t-nagar", "/formats/qr-code-transit-ads", "/industries/real-estate", "/founders/varneeth-varma-nandimandalam", "/partners/fleets"]) {
    await page.goto(path); await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator("h1")).toBeVisible(); await page.waitForLoadState("networkidle");
    if (path === "/advertising/bengaluru") await page.screenshot({ path: `/tmp/ooro-seo/city-${width}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.mouse.wheel(0, 700); await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  }
  expect(errors).toEqual([]);
});


test("configured publishing webhook revalidates eligible pages and rejects unsafe events", async ({ request }) => {
  const secret = process.env.SEO_TEST_PUBLISH_SECRET;
  test.skip(!secret, "Requires a local server configured with the test publishing secret.");
  const headers = { authorization: `Bearer ${secret}` };
  const published = await request.post("/api/seo/publish", { headers, data: { kind: "location", city: "bengaluru", locality: "madiwala" } });
  expect(published.status()).toBe(200);
  expect(await published.json()).toMatchObject({ paths: ["/advertising/bengaluru", "/ads-in/bengaluru/madiwala"], indexNow: "disabled", google: "sitemap-discovery-only" });
  for (const path of ["/advertising/bengaluru", "/ads-in/bengaluru/madiwala"]) {
    expect((await request.get(path)).status(), path).toBe(200);
  }
  for (const data of [{ kind: "location", city: "pune" }, { kind: "journal", url: "https://attacker.example" }, { kind: "location", city: "bengaluru", locality: "missing" }]) {
    expect((await request.post("/api/seo/publish", { headers, data })).status()).toBe(400);
  }
  expect((await request.post("/api/seo/publish", { headers, data: "{}" })).status()).toBe(415);
  expect((await request.post("/api/seo/publish", { headers: { ...headers, "content-type": "application/json" }, data: "x".repeat(5000) })).status()).toBe(400);
});


test("alias redirects are unique and point directly to canonical published routes", () => {
  const redirects = seoRedirects();
  expect(new Set(redirects.map(item => item.source)).size).toBe(redirects.length);
  for (const item of redirects) {
    expect(item.source).not.toBe(item.destination);
    expect(item.permanent).toBe(true);
    expect(item.destination).toMatch(/^\/(advertising|ads-in|formats|industries|partners\/drivers)\//);
  }
});
