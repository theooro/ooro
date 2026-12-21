import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";
export const dynamic = "force-dynamic";
async function handle(request: Request, context: { params: Promise<{ id: string }> }, method: "GET" | "PATCH") {
  try {
    const { id } = await context.params;
    const response = await proxyAdminRequest(`/api/admin/hiring/jobs/${encodeURIComponent(id)}`, { method, ...(method === "PATCH" ? { headers: { "content-type": "application/json" }, body: await request.text() } : {}) });
    return new NextResponse(response.body, { status: response.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (error) { const status = error instanceof AdminAuthError ? error.status : 502; return NextResponse.json({ error: { code: error instanceof AdminAuthError ? error.code : "ADMIN_BACKEND_UNAVAILABLE", message: status === 401 ? "Sign in required." : status === 403 ? "Access denied." : "Hiring job could not be updated." } }, { status }); }
}
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) { return handle(request, context, "GET"); }
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) { return handle(request, context, "PATCH"); }
