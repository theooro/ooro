import { llmsFullText } from "@/src/lib/seo/llms";
export const dynamic = "force-static";
export function GET() { return new Response(llmsFullText(), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=0, s-maxage=3600" } }); }
