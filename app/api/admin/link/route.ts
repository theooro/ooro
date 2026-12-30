import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const response = await proxyAdminRequest("/api/admin/link" + new URL(request.url).search, { redirect: "error" });
    return new Response(response.body, { status: response.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: { message: error instanceof AdminAuthError && error.status !== 502 ? "Access denied." : "Link diagnostics are unavailable." } }, { status: error instanceof AdminAuthError ? error.status : 502, headers: { "cache-control": "no-store" } });
  }
}
