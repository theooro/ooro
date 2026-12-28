import { siteUrl } from "@/lib/site";
import { publishedGuides } from "@/content/guides";
import { cities } from "@/src/data/seo/locations-registry";
import { formats, founders, industries } from "@/src/data/seo/catalog";
import { units } from "../../data/seo/admin-hierarchy";
import { adminIndexGate } from "./admin-index-gate";
import { comparisons } from "../../data/seo/comparisons";
import { globalMarkets } from "../../data/seo/global-markets";
import { marketGate } from "./global-gate";
export type SitemapPartition =
  | "core"
  | "formats"
  | "states"
  | "districts"
  | "cities"
  | "localities"
  | "global"
  | `towns-${number}`;
const buckets: Map<SitemapPartition, string[]> = new Map();
for (const key of ["core", "formats", "states", "districts", "cities", "localities", "global"] as const)
  buckets.set(key, []);
let towns = 0;
for (const u of units.values()) {
  if (!adminIndexGate(u).index) continue;
  const part: SitemapPartition =
    u.level === "COUNTRY"
      ? "core"
      : u.level === "STATE"
        ? "states"
        : u.level === "DISTRICT"
          ? "districts"
          : u.metro === u.slug
            ? "cities"
            : u.level.startsWith("TOWN_") || u.level === "VILLAGE"
              ? `towns-${1 + Math.floor(towns++ / 25000)}`
              : ["LOCALITY", "WARD"].includes(u.level) ||
                  u.path.startsWith("/ads-in/")
                ? "localities"
                : "cities";
  if (!buckets.has(part)) buckets.set(part, []);
  buckets.get(part)!.push(u.path);
}
export interface SitemapEntry {
  path: string;
  lastmod: string | null;
  priority: number;
}
// Content review dates, never the time a crawler fetches the sitemap.
export const seoReviewedOn = "2026-12-07";
const corePaths = [
  "/",
  "/about",
  "/careers",
  "/contact",
  "/advertise",
  "/for-brands",
  "/for-agencies",
  "/how-it-works",
  "/methodology",
  "/bengaluru",
  "/coverage",
  "/bengaluru-advertising-areas",
  "/cab-advertising-bengaluru",
  "/how-to-advertise-on-ooro-screens",
  "/digital-advertising-bengaluru",
  "/auto-rickshaw-advertising-bangalore",
  "/outdoor-advertising-bengaluru",
  "/small-business-advertising-bangalore",
  "/auto-advertising-cost-bengaluru",
  "/guides",
  "/tools/ad-budget-planner",
  "/tools/cpm-compare",
  "/research/india-dooh-mobility-benchmark",
  "/press",
  ...comparisons.map((c) => `/compare/${c.slug}`),
];
export function sitemapEntries(partition: SitemapPartition): SitemapEntry[] {
  const entries = (
    paths: readonly string[],
    priority: number,
    lastmod: string | null = seoReviewedOn,
  ) => paths.map((path) => ({ path, priority, lastmod }));
  const pages = entries(buckets.get(partition) ?? [], 0.7, "2026-12-20");
  if (partition === "formats")
    return entries(["/formats", ...formats.map((format) => `/formats/${format.slug}`)], 0.8, "2026-12-27");
  if (partition === "global")
    return [
      ...entries(["/global"], 0.5, "2026-12-27"),
      ...entries(globalMarkets.filter((m) => marketGate(m).index).map((m) => `/global/${m.slug}`), 0.5),
    ];
  if (partition !== "core") return pages;
  return [
    ...pages,
    ...entries(corePaths, 0.7, null).map((entry) =>
      ["/", "/about", "/advertise"].includes(entry.path)
        ? { ...entry, lastmod: seoReviewedOn }
        : entry,
    ),
    ...entries(
      [
        "/advertising",
        "/industries",
        "/tools/dooh-cost-calculator",
        "/tools/campaign-brief-builder",
        "/partners/fleets",
      ],
      0.8,
    ),
    ...entries(
      cities
        .filter((city) => city.status === "ACTIVE_PILOT")
        .map((city) => `/partners/drivers/${city.slug}`),
      0.6,
    ),
    ...entries(
      [
        ...industries.map((industry) => `/industries/${industry.slug}`),
      ],
      0.7,
    ),
    ...entries(
      ["/founders", ...founders.map((person) => `/founders/${person.slug}`)],
      0.7,
    ),
    ...entries(["/field-journal"], 0.6, null),
    ...publishedGuides.map((guide) => ({
      path: `/guides/${guide.slug}`,
      priority: 0.6,
      lastmod: guide.dateModified ?? null,
    })),
  ];
}
export const sitemapPartitions = [...buckets.keys()].filter((partition) => sitemapEntries(partition).length > 0);
export function escapeXml(text: string): string {
  return text.replace(
    /[<>&"']/g,
    (char) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[char]!,
  );
}
export function sitemapXml(partition: SitemapPartition): string {
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemapEntries(
    partition,
  )
    .map(
      (entry) =>
        `<url><loc>${escapeXml(`${siteUrl}${entry.path}`)}</loc>${entry.lastmod ? `<lastmod>${entry.lastmod}</lastmod>` : ""}<priority>${entry.priority}</priority></url>`,
    )
    .join("")}</urlset>`;
}
export function sitemapIndexXml(): string {
  return `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemapPartitions.map((partition) => `<sitemap><loc>${siteUrl}/sitemaps/${partition}.xml</loc></sitemap>`).join("")}</sitemapindex>`;
}
export function indexablePaths(): ReadonlySet<string> {
  return new Set(
    sitemapPartitions.flatMap((partition) =>
      sitemapEntries(partition).map((entry) => entry.path),
    ),
  );
}
