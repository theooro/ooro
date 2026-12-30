import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";

async function forward(request: Request, context: { params: Promise<{ resource: string }> }) {
  const { resource } = await context.params;
  if (!["brightness", "access", "location-grants", "shifts", "radius", "passenger"].includes(resource)) return new Response(null, { status: 404 });
  const url = new URL(request.url);
  const post = request.method === "POST";
  if (post && request.headers.get("origin") !== url.origin) return new Response(null, { status: 403 });
  try {
    const result = await proxyAdminRequest("/api/admin/v1/" + resource + url.search, {
      method: request.method, redirect: "error",
      headers: post ? { "content-type": "application/json" } : {},
      body: post ? await request.text() : undefined,
    });
    return new Response(result.body, { status: result.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (error) {
    return new Response(null, { status: error instanceof AdminAuthError ? error.status : 502 });
  }
}
export { forward as GET, forward as POST };
