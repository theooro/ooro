import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";
import { isAcceptedAdminRequestOrigin } from "@/lib/auth/request-origin";

export const dynamic = "force-dynamic";

/** Permissions are enforced by the API; this only carries the signed-in session to it. */
async function forward(request: Request) {
  const post = request.method === "POST";
  const { headers, url } = request;
  if (post && !isAcceptedAdminRequestOrigin({ origin: headers.get("origin"), referer: headers.get("referer"), host: headers.get("host"), forwardedHost: headers.get("x-forwarded-host"), requestOrigin: new URL(url).origin })) return new Response(null, { status: 403 });
  try {
    const result = await proxyAdminRequest("/api/admin/support/cases" + new URL(url).search, {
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
