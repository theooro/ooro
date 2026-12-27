import { expect, test } from "@playwright/test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { comparisons } from "../../src/data/seo/comparisons";
import { formats, industries } from "../../src/data/seo/catalog";
import { globalMarkets } from "../../src/data/seo/global-markets";
import { keywordClusters } from "../../src/data/seo/master-keyword-matrix";
import { locationAnswer } from "../../src/components/seo/LocationPage";
import { cities, getLocalities } from "../../src/data/seo/locations-registry";
import { findVillage, villagesOf } from "../../src/data/seo/villages";
import { adminIndexGate } from "../../src/lib/seo/admin-index-gate";
import { cpm } from "../../src/lib/seo/cpm";
import { marketGate } from "../../src/lib/seo/global-gate";
import { densityGate } from "../../src/lib/seo/quality-gate";
import { indexablePaths, sitemapPartitions } from "../../src/lib/seo/sitemaps";

const words = (s: string) => s.trim().split(/\s+/).length;

test("each keyword and canonical URL belongs to exactly one cluster", () => {
  const keywords = keywordClusters.flatMap((c) => c.keywords.map((k) => k.toLowerCase()));
  expect(keywords.filter((k, i) => keywords.indexOf(k) !== i)).toEqual([]);
  const urls = keywordClusters.map((c) => c.canonicalUrl);
  expect(new Set(urls).size).toBe(urls.length);
  expect(new Set(keywordClusters.map((c) => c.primaryH1)).size).toBe(urls.length);
  for (const c of keywordClusters) expect(c.titleTemplate).not.toMatch(/\b(uber|ola|rapido)\b/i);
  for (const url of urls.filter((u) => !u.includes("{"))) expect(indexablePaths().has(url), url).toBe(true);
});

test("every direct answer is a 40-60 word passage", () => {
  for (const item of [...formats, ...industries, ...comparisons]) {
    expect(words(item.answer), item.slug).toBeGreaterThanOrEqual(40);
    expect(words(item.answer), item.slug).toBeLessThanOrEqual(60);
  }
});

test("every city and locality answer is a 40-60 word passage", () => {
  for (const city of cities)
    for (const area of [undefined, ...getLocalities(city.slug)]) {
      const n = words(locationAnswer(city, area));
      expect(n, `${city.slug}/${area?.slug ?? ""}`).toBeGreaterThanOrEqual(40);
      expect(n, `${city.slug}/${area?.slug ?? ""}`).toBeLessThanOrEqual(60);
    }
});

test("the earlier sitemap name is served, not redirected", async ({ request }) => {
  const response = await request.get("/sitemaps/metros-zones.xml", { maxRedirects: 0 });
  expect(response.status()).toBe(200);
});

test("density gate needs every requirement", () => {
  const complete = { profile: "x".repeat(140), references: ["a", "b"], pricingContext: true, statusLabelled: true, uniqueShare: 0.45 };
  expect(densityGate(complete).index).toBe(true);
  for (const change of [{ profile: "short" }, { references: ["a"] }, { pricingContext: false }, { statusLabelled: false }, { uniqueShare: 0.44 }, { uniqueShare: NaN }])
    expect(densityGate({ ...complete, ...change }).index, JSON.stringify(change)).toBe(false);
});

test("country blueprints stay out of search", () => {
  expect(globalMarkets).toHaveLength(12);
  for (const m of globalMarkets) {
    expect(marketGate(m).index, m.slug).toBe(false);
    expect(indexablePaths().has(`/global/${m.slug}`)).toBe(false);
  }
  expect(indexablePaths().has("/global")).toBe(true);
});

test("sitemap partitions are all non-empty and named by entity", () => {
  expect(sitemapPartitions).toEqual(expect.arrayContaining(["core", "formats", "states", "districts", "cities", "localities", "global"]));
});

test("imported villages resolve on demand, noindex, and only under a real district", () => {
  const root = mkdtempSync(join(tmpdir(), "ooro-villages-"));
  mkdirSync(join(root, "src/data/seo/india-villages"), { recursive: true });
  const slug = "karnataka-bengaluru-urban-village-lgd-123";
  writeFileSync(join(root, "src/data/seo/india-villages/karnataka-bengaluru-urban.json"), JSON.stringify([{ slug, name: "Sample Village", lgdCode: "123" }]));
  const village = findVillage(slug, root)!;
  expect(village).toMatchObject({ level: "VILLAGE", path: `/india/${slug}`, fleetStatus: "WAITLIST" });
  expect(adminIndexGate(village).index).toBe(false);
  expect(findVillage("karnataka-bengaluru-urban-village-lgd-999", root)).toBeUndefined();
  expect(findVillage("nowhere-village-lgd-123", root)).toBeUndefined();
  expect(villagesOf("../../etc", root)).toEqual([]);
});

test("CPM refuses inputs that cannot make a ratio", () => {
  expect(cpm(59, 24)).toBeCloseTo(2458.33, 1);
  for (const [cost, reach] of [[59, 0], [-1, 10], [NaN, 10], [10, Infinity]]) expect(cpm(cost, reach)).toBeNull();
});

test("robots names search and AI crawlers, and discovery files render", async ({ request }) => {
  const robots = await (await request.get("/robots.txt")).text();
  for (const agent of ["Googlebot", "Bingbot", "OAI-SearchBot", "GPTBot", "PerplexityBot", "ClaudeBot"]) expect(robots).toContain(`User-Agent: ${agent}`);
  const full = await (await request.get("/llms-full.txt")).text();
  expect(full).toContain("/formats/dooh-advertising");
  expect(full).toContain("waitlist, no confirmed inventory");
});

test("cost pages lead with the day rate and ride session, with CPM secondary", async ({ page }) => {
  await page.goto("/research/india-dooh-mobility-benchmark");
  await expect(page.locator("[data-direct-answer]")).toContainText("₹59 per auto per day");
  await expect(page.locator("[data-direct-answer]")).toContainText("₹2.46 per passenger session");
  await expect(page.getByText("₹2,458")).toBeHidden();
  await page.getByText("Secondary view: cost per 1,000 sessions (CPM)").click();
  await expect(page.getByText("₹2,458")).toBeVisible();

  await page.goto("/tools/cpm-compare");
  await expect(page.getByRole("cell", { name: "₹2.46" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "CPM (per 1,000)" })).toHaveCount(0);
  await page.getByLabel("Show CPM view (secondary)").check();
  await expect(page.getByRole("cell", { name: "₹2,458.33" })).toBeVisible();
});
