import { expect, test } from "@playwright/test";
import {
  units,
  descendants,
  lineage,
} from "../../src/data/seo/admin-hierarchy";
import { adminIndexGate } from "../../src/lib/seo/admin-index-gate";
import { indexablePaths, sitemapEntries } from "../../src/lib/seo/sitemaps";

test("every administrative canonical agrees with the publication gate", () => {
  const paths = indexablePaths();
  const all = [...units.values()];
  // Directory pages wait for local evidence before they enter search.
  expect(sitemapEntries("states")).toHaveLength(0);
  expect(
    all
      .filter((u) => u.fleetStatus !== "WAITLIST")
      .map((u) => u.slug)
      .sort(),
  ).toEqual(["bengaluru"]);
  expect(new Set(all.map((u) => u.path)).size).toBe(all.length);
  expect(
    all.filter((u) => paths.has(u.path) !== adminIndexGate(u).index),
  ).toEqual([]);
  expect(all.filter((u) => u.level === "WARD" && paths.has(u.path))).toEqual(
    [],
  );
  expect(
    all.filter(
      (u) =>
        lineage(u)[0].slug !== "india" ||
        u.nearbySlugs.some((s) => !units.has(s)),
    ),
  ).toEqual([]);
  for (const [slug, count] of [
    ["bengaluru", 369],
    ["chennai", 200],
  ] as const) {
    const wards = descendants(units.get(slug)!).filter(
      (u) => u.level === "WARD",
    );
    expect(wards).toHaveLength(count);
    expect(wards.every((w) => Number(w.areaSqKm) > 0)).toBeTruthy();
  }
  for (const u of all.filter((u) => u.wardCount))
    expect(
      descendants(u).filter((v) => v.level === "WARD"),
      u.slug,
    ).toHaveLength(u.wardCount!);
});
test("ward hubs are server rendered, searchable and preserve brief geography", async ({
  page,
  request,
}) => {
  const path = "/india/chennai-zone-15";
  const html = await (await request.get(path)).text();
  expect(html).toContain('href="/india/chennai-ward-200"');
  await page.goto(path);
  await page.getByLabel("Coverage type").selectOption("Wards");
  await page.getByLabel("Search coverage").fill("Ward 200");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("link", { name: "Brief for Ward 200" }).click();
  await expect(page.locator("dd").first()).toContainText(
    "South Chennai / Sozhanganallur / Ward 200",
  );
  await page.goto("/india/chennai-ward-200");
  await expect(page.locator("meta[name=robots]")).toHaveAttribute(
    "content",
    "noindex, follow",
  );
  const nodes = (
    await page.locator('script[type="application/ld+json"]').allTextContents()
  ).flatMap((t) => JSON.parse(t)["@graph"] ?? []);
  const crumbs = nodes.find((n) => n["@type"] === "BreadcrumbList");
  expect(crumbs.itemListElement.map((x: { name: string }) => x.name)).toEqual([
    "India",
    "Tamil Nadu",
    "Chennai",
    "Greater Chennai Corporation",
    "South Chennai",
    "Sozhanganallur",
    "Ward 200",
  ]);
  expect(
    nodes.find((n) => n.serviceType === "AdvertisingService").areaServed.name,
  ).toBe("Ward 200");
});

test("national import validates both formats without changing the published snapshot", async ({}, testInfo) => {
  const { writeFileSync, readFileSync, mkdirSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const dir = testInfo.outputPath("snapshot");
  mkdirSync(resolve(dir, "src/data/seo"), { recursive: true });
  const states = [...units.values()].filter((u) => u.level === "STATE");
  const districts = Array.from({ length: 802 }, (_, i) => ({
    state: states[i % 36].name,
    district: "Sample " + i,
    districtCode: i + 1,
  }));
  const csv = [
    "state,district,town,townCode,townType",
    ...Array.from({ length: 7935 }, (_, i) => {
      const d = districts[i % 802];
      return [
        d.state,
        d.district,
        '"Test, ' + i + '"',
        String(i + 1).padStart(6, "0"),
        i < 4041 ? "ST" : "CT",
      ].join(",");
    }),
  ];
  writeFileSync(resolve(dir, "districts.json"), JSON.stringify(districts));
  const input = resolve(dir, "towns.csv");
  writeFileSync(input, csv.join("\r\n"));
  // tsx belongs to apps/api; a clean install does not link it at the root.
  const { createRequire } = await import("node:module");
  const tsx = createRequire(resolve("apps/api/package.json")).resolve("tsx/cli");
  const run = () =>
    spawnSync(
      process.execPath,
      [
        tsx,
        resolve("scripts/import-india-admin.ts"),
        "towns.csv",
        "districts.json",
        "--national",
      ],
      { cwd: dir, encoding: "utf8" },
    );
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  const output = resolve(dir, "src/data/seo/india-import.json");
  const before = readFileSync(output, "utf8");
  const records = JSON.parse(before);
  expect(records).toHaveLength(8737);
  expect(records[802]).toMatchObject({
    name: "Test, 0",
    censusCode: "000001",
    level: "TOWN_STATUTORY",
    parentSlug: records[0].slug,
  });
  expect(records.at(-1).level).toBe("TOWN_CENSUS");
  writeFileSync(input, csv.concat(csv[1]).join("\n"));
  expect(run().stderr).toContain("duplicate code");
  expect(readFileSync(output, "utf8")).toBe(before);
});
