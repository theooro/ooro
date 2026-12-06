import { sitemapIndexXml } from "@/src/lib/seo/sitemaps";
export const dynamic = "force-static";
export function GET() { return new Response(sitemapIndexXml(), { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=0, s-maxage=3600" } }); }
