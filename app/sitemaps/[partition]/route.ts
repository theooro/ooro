import {
  sitemapPartitions,
  sitemapXml,
  type SitemapPartition,
} from "@/src/lib/seo/sitemaps";
export const dynamic = "force-static";
export function generateStaticParams() {
  return sitemapPartitions.map((partition) => ({
    partition: `${partition}.xml`,
  }));
}
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ partition: string }> },
) {
  const { partition } = await params;
  const name = partition.endsWith(".xml") ? partition.slice(0, -4) : "";
  if (["cities", "solutions", "founders-journal"].includes(name))
    return new Response(null, {
      status: 308,
      headers: {
        Location:
          name === "cities"
            ? "/sitemaps/metros-zones.xml"
            : "/sitemaps/core.xml",
      },
    });
  if (!sitemapPartitions.includes(name as SitemapPartition))
    return new Response("Not found", { status: 404 });
  return new Response(sitemapXml(name as SitemapPartition), {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=0, s-maxage=3600",
    },
  });
}
