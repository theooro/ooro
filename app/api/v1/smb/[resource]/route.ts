import { cookies } from "next/headers";
import { WEB_SESSION_COOKIE } from "@/lib/auth/session";
import { backendApiUrl } from "@/lib/backend-url";

async function forward(request: Request, context: { params: Promise<{ resource: string }> }) {
  const { resource } = await context.params;
  if (!["creatives", "application", "wallet", "recharge", "bookings", "report"].includes(resource)) return new Response(null, { status: 404 });
  const token = (await cookies()).get(WEB_SESSION_COOKIE)?.value;
  if (!token) return new Response(null, { status: 401 });
  const base = backendApiUrl();
  if (!base) return new Response(null, { status: 503 });
  const url = new URL(request.url);
  const post = request.method === "POST";
  if (post && request.headers.get("origin") !== url.origin) return new Response(null, { status: 403 });
  const result = await fetch(base + "/api/v1/smb/" + resource + url.search, {
    method: request.method, cache: "no-store", redirect: "error",
    headers: { authorization: "Bearer " + token, ...(post ? { "content-type": "application/json" } : {}) },
    body: post ? await request.text() : undefined,
  });
  return new Response(result.body, { status: result.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
export { forward as GET, forward as POST };
