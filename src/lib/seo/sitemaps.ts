import { siteUrl } from "@/lib/site";
import { publishedGuides } from "@/content/guides";
import { cities } from "@/src/data/seo/locations-registry";
import { founders, industries } from "@/src/data/seo/catalog";
import { guides } from "./onpage-engine";
import { publishedUnits, townShards } from "./admin-index-gate";
const groups = {
  states: ["STATE"],
  districts: ["DISTRICT"],
  "metros-zones": ["MUNICIPAL_CORPORATION", "ZONE"],
  localities: ["LOCALITY", "CORRIDOR", "WARD"],
};
const shards = townShards(publishedUnits);
const fixed = [
  "core",
  "states",
  "districts",
  "metros-zones",
  "localities",
  "mobility-pillars",
  "solutions",
  "founders-journal",
] as const;
export type SitemapPartition = (typeof fixed)[number] | `towns-${number}`;
export const sitemapPartitions: SitemapPartition[] = [
  ...fixed,
  ...shards.map((_, i): SitemapPartition => `towns-${i + 1}`),
];
export interface SitemapEntry {
  path: string;
  lastmod: string | null;
  priority: number;
}
// Content review dates, never the time a crawler fetches the sitemap.
export const seoReviewedOn = "2026-12-07";
const regionalReview = "2026-12-20";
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
];
export function sitemapEntries(partition: SitemapPartition): SitemapEntry[] {
  const entries = (
    paths: readonly string[],
    priority: number,
    lastmod: string | null = seoReviewedOn,
  ) => paths.map((path) => ({ path, priority, lastmod }));
  switch (partition) {
    case "core":
      return [
        ...entries(corePaths, 0.7, null).map((entry) =>
          ["/", "/coverage"].includes(entry.path)
            ? { ...entry, lastmod: regionalReview }
            : ["/about", "/advertise"].includes(entry.path)
              ? { ...entry, lastmod: seoReviewedOn }
              : entry,
        ),
        ...entries(
          [
            "/advertising",
            "/formats",
            "/industries",
            "/tools/dooh-cost-calculator",
            "/tools/campaign-brief-builder",
            "/partners/fleets",
          ],
          0.8,
          regionalReview,
        ),
        ...entries(
          cities
            .filter((city) => city.status === "ACTIVE_PILOT")
            .map((city) => `/partners/drivers/${city.slug}`),
          0.6,
          regionalReview,
        ),
      ];
    case "states":
    case "districts":
    case "metros-zones":
    case "localities":
      return entries(
        publishedUnits
          .filter((u) => groups[partition].includes(u.level))
          .map((u) => u.path),
        partition === "localities" ? 0.7 : 0.8,
        regionalReview,
      );
    case "mobility-pillars":
      return entries(
        guides
          .filter(
            (g) =>
              g.kind === "mobility" ||
              g.kind === "commute" ||
              g.kind === "format",
          )
          .map((g) => g.path),
        0.8,
        regionalReview,
      );
    default:
      return entries(
        shards[Number(partition.slice(6)) - 1] ?? [],
        0.8,
        regionalReview,
      );
    case "solutions":
      return entries(
        industries.map((industry) => `/industries/${industry.slug}`),
        0.7,
      );
    case "founders-journal":
      return [
        ...entries(
          [
            "/founders",
            ...founders.map((person) => `/founders/${person.slug}`),
          ],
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
}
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
