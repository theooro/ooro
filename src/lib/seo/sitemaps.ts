import { siteUrl } from "@/lib/site";
import { publishedGuides } from "@/content/guides";
import { cities, cityPath, getCity, localities, localityPath } from "@/src/data/seo/locations-registry";
import { formats, founders, industries } from "@/src/data/seo/catalog";
import { locationQuality } from "./quality-gate";
export const sitemapPartitions = ["core", "cities", "localities", "solutions", "founders-journal"] as const;
export type SitemapPartition = typeof sitemapPartitions[number];
export interface SitemapEntry { path: string; lastmod: string | null; priority: number }
// Content review dates, never the time a crawler fetches the sitemap.
export const seoReviewedOn = "2026-12-07";
const corePaths = ["/", "/about", "/careers", "/contact", "/advertise", "/for-brands", "/for-agencies", "/how-it-works", "/methodology", "/bengaluru", "/coverage", "/bengaluru-advertising-areas", "/cab-advertising-bengaluru", "/how-to-advertise-on-ooro-screens", "/digital-advertising-bengaluru", "/auto-rickshaw-advertising-bangalore", "/outdoor-advertising-bengaluru", "/small-business-advertising-bangalore", "/auto-advertising-cost-bengaluru", "/guides", "/tools/ad-budget-planner"];
export function sitemapEntries(partition: SitemapPartition): SitemapEntry[] {
  const entries = (paths: readonly string[], priority: number, lastmod: string | null = seoReviewedOn) => paths.map(path => ({ path, priority, lastmod }));
  switch (partition) {
    case "core": return [...entries(corePaths, 0.7, null).map(entry => ["/", "/about", "/advertise"].includes(entry.path) ? { ...entry, lastmod: seoReviewedOn } : entry), ...entries(["/advertising", "/formats", "/industries", "/tools/dooh-cost-calculator", "/tools/campaign-brief-builder", "/partners/fleets"], 0.8), ...entries(cities.filter(city => city.status === "ACTIVE_PILOT").map(city => `/partners/drivers/${city.slug}`), 0.6)];
    case "cities": return entries(cities.filter(city => locationQuality(city).index).map(cityPath), 0.8);
    case "localities": return entries(localities.filter(area => { const city = getCity(area.citySlug); return city && locationQuality(city, area).index; }).map(localityPath), 0.7);
    case "solutions": return entries([...formats.map(format => `/formats/${format.slug}`), ...industries.map(industry => `/industries/${industry.slug}`)], 0.7);
    case "founders-journal": return [...entries(["/founders", ...founders.map(person => `/founders/${person.slug}`)], 0.7), ...entries(["/field-journal"], 0.6, null), ...publishedGuides.map(guide => ({ path: `/guides/${guide.slug}`, priority: 0.6, lastmod: guide.dateModified ?? null }))];
  }
}
export function escapeXml(text: string): string { return text.replace(/[<>&"']/g, char => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[char]!); }
export function sitemapXml(partition: SitemapPartition): string { return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemapEntries(partition).map(entry => `<url><loc>${escapeXml(`${siteUrl}${entry.path}`)}</loc>${entry.lastmod ? `<lastmod>${entry.lastmod}</lastmod>` : ""}<priority>${entry.priority}</priority></url>`).join("")}</urlset>`; }
export function sitemapIndexXml(): string { return `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemapPartitions.map(partition => `<sitemap><loc>${siteUrl}/sitemaps/${partition}.xml</loc></sitemap>`).join("")}</sitemapindex>`; }
export function indexablePaths(): ReadonlySet<string> { return new Set(sitemapPartitions.flatMap(partition => sitemapEntries(partition).map(entry => entry.path))); }
