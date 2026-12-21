import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";
export const dynamic = "force-dynamic";
async function handle(request: Request, context: { params: Promise<{ userId: string }> }, method: "POST" | "DELETE") {
  try { const { userId } = await context.params; const response = await proxyAdminRequest(`/api/admin/hiring/hr-access/${encodeURIComponent(userId)}`, { method }); return new NextResponse(response.body, { status: response.status, headers: { "content-type": "application/json", "cache-control": "no-store" } }); }
  catch (error) { const status = error instanceof AdminAuthError ? error.status : 502; return NextResponse.json({ error: { code: error instanceof AdminAuthError ? error.code : "ADMIN_BACKEND_UNAVAILABLE", message: status === 401 ? "Sign in required." : status === 403 ? "Super Admin access is required." : "HR access could not be changed." } }, { status }); }
}
export async function POST(request: Request, context: { params: Promise<{ userId: string }> }) { return handle(request, context, "POST"); }
export async function DELETE(request: Request, context: { params: Promise<{ userId: string }> }) { return handle(request, context, "DELETE"); }
