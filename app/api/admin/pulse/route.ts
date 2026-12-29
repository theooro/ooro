import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const result = await proxyAdminRequest("/api/admin/pulse" + new URL(request.url).search, { redirect: "error" });
    return new Response(result.body, { status: result.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (error) {
    return new Response(null, { status: error instanceof AdminAuthError ? error.status : 502, headers: { "cache-control": "no-store" } });
  }
}
