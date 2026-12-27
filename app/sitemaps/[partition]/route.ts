import {
  sitemapPartitions,
  sitemapXml,
  type SitemapPartition,
} from "@/src/lib/seo/sitemaps";
export const dynamic = "force-static";
export function generateStaticParams() {
  return sitemapPartitions.map((partition) => ({
    partition: `${partition}.xml`,
  })).concat({ partition: "metros-zones.xml" });
}
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ partition: string }> },
) {
  const { partition } = await params;
  let name = partition.endsWith(".xml") ? partition.slice(0, -4) : "";
  // Served, not redirected: cities.xml once redirected here permanently, so a redirect back could loop.
  if (name === "metros-zones") name = "cities";
  // Earlier partition names stay resolvable for crawlers that already know them.
  const renamed: Record<string, string> = { solutions: "core", "founders-journal": "core", "towns-1": "core" };
  if (Object.hasOwn(renamed, name) && !sitemapPartitions.includes(name as SitemapPartition))
    return new Response(null, { status: 308, headers: { Location: `/sitemaps/${renamed[name]}.xml` } });
  if (!sitemapPartitions.includes(name as SitemapPartition))
    return new Response("Not found", { status: 404 });
  return new Response(sitemapXml(name as SitemapPartition), {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=0, s-maxage=3600",
    },
  });
}
