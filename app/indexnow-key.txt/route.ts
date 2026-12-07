import { indexNowKey } from "@/src/lib/seo/instant-indexer";
export const dynamic = "force-dynamic";
export function GET() {
  const key = process.env.SEO_INDEXNOW_ENABLED === "true" && indexNowKey();
  return new Response(key || "Not configured", { status: key ? 200 : 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}
