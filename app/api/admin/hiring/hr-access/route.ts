import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";
export const dynamic = "force-dynamic";
export async function GET() {
  try { const response = await proxyAdminRequest("/api/admin/hiring/hr-access"); return new NextResponse(response.body, { status: response.status, headers: { "content-type": "application/json", "cache-control": "no-store" } }); }
  catch (error) { const status = error instanceof AdminAuthError ? error.status : 502; return NextResponse.json({ error: { code: error instanceof AdminAuthError ? error.code : "ADMIN_BACKEND_UNAVAILABLE", message: status === 401 ? "Sign in required." : status === 403 ? "Super Admin access is required." : "HR access is unavailable." } }, { status }); }
}
