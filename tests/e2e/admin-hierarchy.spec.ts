import { expect, test } from "@playwright/test";
import {
  admin,
  buildTree,
  seedUnits,
} from "../../src/data/seo/admin-hierarchy";
import { importRows, parseRows } from "../../src/lib/seo/admin-import";
import {
  adminIndexGate,
  decisions,
  townShards,
} from "../../src/lib/seo/admin-index-gate";
import {
  indexablePaths,
  sitemapPartitions,
  sitemapEntries,
} from "../../src/lib/seo/sitemaps";
import { guides } from "../../src/lib/seo/onpage-engine";
test("active fleet isolation, ward assignments and sitemap parity", () => {
  const units = admin.nodes;
  expect(
    units
      .filter((u) => u.fleetStatus === "VERIFIED_ACTIVE")
      .map((x) => x.name)
      .sort(),
  ).toEqual(["Bengaluru", "Chennai", "Hyderabad"]);
  expect(
    units.filter((u) => u.level === "STATE" && adminIndexGate(u).index),
  ).toHaveLength(36);
  const wards = units.filter(
    (u) => u.level === "WARD" && u.metro === "bengaluru",
  );
  expect(wards).toHaveLength(369);
  expect(wards.every((w) => w.areaSqKm && w.areaSqKm > 0)).toBe(true);
  const corp = units.filter(
    (u) => u.metro === "bengaluru" && u.level === "MUNICIPAL_CORPORATION",
  );
  expect(
    corp.map((c) => c.children.filter((x) => x.level === "WARD").length),
  ).toEqual([112, 72, 72, 63, 50]);
  const zones = units.filter((u) => u.slug.startsWith("chennai-zone-"));
  expect(zones).toHaveLength(15);
  expect(
    zones.map((z) => z.children.filter((x) => x.level === "WARD").length),
  ).toEqual([14, 8, 11, 15, 15, 15, 15, 15, 18, 16, 13, 12, 13, 11, 9]);
  for (const [n, z] of [
    [22, 2],
    [23, 3],
    [168, 13],
    [180, 13],
    [181, 14],
    [192, 15],
    [200, 15],
  ])
    expect(admin.bySlug.get("chennai-ward-" + n)?.parentSlug).toBe(
      "chennai-zone-" + z,
    );
  const paths = indexablePaths();
  expect(
    units.filter((u) => u.level === "WARD" && paths.has(u.path)),
  ).toHaveLength(0);
  expect(
    units.every((u) => paths.has(u.path) === adminIndexGate(u).index),
  ).toBe(true);
  expect(guides.every((g) => paths.has(g.path))).toBe(true);
  expect(paths.size).toBe(sitemapPartitions.flatMap(sitemapEntries).length);
});
test("source imports handle 802 districts and 7935 towns, without publishing raw records", () => {
  const districts = Array.from({ length: 802 }, (_, i) => ({
    statename: "Karnataka",
    districtname: "Test district " + i,
    districtcode: String(1000 + i),
  }));
  const towns = Array.from({ length: 7935 }, (_, i) => ({
    statename: "Karnataka",
    townstatus: i < 4041 ? "ST" : "CT",
    districtcode: String(1000 + (i % 802)),
    towncode: String(100000 + i),
    townname: "Test town " + i,
  }));
  const rows = importRows([
    { source: "census", rows: [...towns, ...districts] },
  ]);
  expect(rows.filter((x) => x.level === "TOWN_STATUTORY")).toHaveLength(4041);
  expect(rows.filter((x) => x.level === "TOWN_CENSUS")).toHaveLength(3894);
  const results = decisions(buildTree([...seedUnits(), ...rows]));
  expect(rows.every((x) => results.get(x.slug)?.index === false)).toBeTruthy();
  const model = rows.find((r) => r.level === "TOWN_CENSUS")!;
  const generated = Array.from({ length: 50001 }, (_, i) => ({
    ...model,
    path: "/town/" + i,
  }));
  expect(townShards(generated).map((x) => x.length)).toEqual([25000, 25000, 1]);
  expect(() => townShards([], 25001)).toThrow();
});
test("CSV and JSON import resolves aliases, detects duplicate planning copy and rejects unsafe links", () => {
  const districts = parseRows(
    "State Name (In English),District Code,District Name (In English)\r\nKarnataka,001,Bengaluru Urban",
    false,
  );
  const towns = parseRows(
    JSON.stringify(
      [1, 2].map((i) => ({
        state: "IN-KA",
        districtCode: "001",
        townCode: "000" + i,
        townName: "Area " + i,
        townType: "CT",
        commuterProfile:
          "Test an evening pickup offer on the commuter journey and ask customers to select the correct terminal entrance when they order.",
        majorCorridors: ["Station Road"],
        keyLandmarks: ["Library", "Terminal"],
      })),
    ),
    true,
  );
  const rows = importRows([{ source: "lgd", rows: [...towns, ...districts] }]);
  expect(rows.find((x) => x.name === "Bengaluru Urban")?.lgdCode).toBe("001");
  const tree = buildTree([
    ...seedUnits().filter((u) => !rows.find((r) => r.slug === u.slug)),
    ...rows,
  ]);
  const checks = decisions(tree);
  expect(
    rows
      .filter((x) => x.level === "TOWN_CENSUS")
      .every((x) => checks.get(x.slug)?.index === false),
  ).toBeTruthy();
  expect(() => importRows([{ source: "lgd", rows: towns }])).toThrow(/parent/);
  expect(() =>
    importRows([{ source: "lgd", rows: [...districts, ...districts] }]),
  ).toThrow(/Duplicate/);
  expect(() =>
    importRows([
      {
        source: "lgd",
        rows: [{ ...districts[0], fleetstatus: "VERIFIED_ACTIVE" }],
      },
    ]),
  ).toThrow(/Fleet/);
});
test("ward pages follow without indexing, region tables work without JavaScript", async ({
  request,
}) => {
  const response = await request.get(
    "/ads-in/tamil-nadu/ward/chennai-ward-168",
  );
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html).toContain('content="noindex, follow"');
  expect(html).toContain("Greater Chennai Corporation");
  const state = await request.get("/ads-in/tamil-nadu/district/chennai");
  expect(
    (await state.text()).match(
      /href="\/ads-in\/tamil-nadu\/ward\/chennai-ward-\d+"/g,
    ),
  ).toHaveLength(200);
});
test("ward filters carry administrative context to the campaign brief", async ({
  page,
}) => {
  await page.goto("/ads-in/tamil-nadu/chennai");
  const section = page.locator("#coverage-explorer");
  await section.locator("select").selectOption("Wards");
  await expect(section.locator("tbody tr")).toHaveCount(200);
  await section.locator("input").fill("Ward 168");
  await expect(section.locator("tbody tr")).toHaveCount(1);
  await section
    .getByRole("link", { name: "Build a brief for Ward 168" })
    .click();
  await expect(page).toHaveURL(
    /district=tamil-nadu-chennai-district.*zone=chennai-zone-13/,
  );
  await expect(page.getByLabel("Preferred areas")).toHaveValue(
    /Ward 168.*Adyar.*Chennai.*Tamil Nadu/,
  );
});
