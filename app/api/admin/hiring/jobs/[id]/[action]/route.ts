import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";
export const dynamic = "force-dynamic";
export async function POST(_request: Request, context: { params: Promise<{ id: string; action: string }> }) {
  try {
    const { id, action } = await context.params;
    const response = await proxyAdminRequest(`/api/admin/hiring/jobs/${encodeURIComponent(id)}/${encodeURIComponent(action)}`, { method: "POST" });
    return new NextResponse(response.body, { status: response.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (error) { const status = error instanceof AdminAuthError ? error.status : 502; return NextResponse.json({ error: { code: error instanceof AdminAuthError ? error.code : "ADMIN_BACKEND_UNAVAILABLE", message: status === 401 ? "Sign in required." : status === 403 ? "Access denied." : "Hiring job could not be updated." } }, { status }); }
}
