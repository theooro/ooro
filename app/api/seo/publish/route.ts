import { revalidatePath } from "next/cache";
import { authorizedPublication, notifyPublication, publicationPaths, publicationSchema } from "@/src/lib/seo/instant-indexer";
import { sitemapPartitions } from "@/src/lib/seo/sitemaps";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function boundedJson(request: Request): Promise<unknown> {
  const reader = request.body?.getReader(); if (!reader) throw new Error("Missing body");
  const chunks: Uint8Array[] = []; let size = 0;
  try { while (true) { const result = await reader.read(); if (result.done) break; size += result.value.byteLength; if (size > 4096) { await reader.cancel(); throw new Error("Body too large"); } chunks.push(result.value); } } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (!process.env.SEO_PUBLISH_SECRET || process.env.SEO_PUBLISH_SECRET.length < 32) return Response.json({ error: "Publishing webhook is not configured" }, { status: 503, headers });
  if (!authorizedPublication(request.headers.get("authorization"), process.env.SEO_PUBLISH_SECRET)) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return Response.json({ error: "Expected application/json" }, { status: 415, headers });
  let paths: string[];
  try { paths = publicationPaths(publicationSchema.parse(await boundedJson(request))); } catch { return Response.json({ error: "Invalid or ineligible publication event" }, { status: 400, headers }); }
  for (const path of [...paths, "/sitemap.xml", "/llms.txt","/llms-full.txt", ...sitemapPartitions.map(partition => `/sitemaps/${partition}.xml`)]) revalidatePath(path);
  try { const result = await notifyPublication(paths); return Response.json({ paths, ...result, note: "Notification does not guarantee crawling or indexing." }, { headers }); } catch { return Response.json({ error: "Indexing notification failed; retry the same event", paths }, { status: 502, headers }); }
}
