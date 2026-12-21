import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";
export const dynamic = "force-dynamic";
async function handle(request: Request, method: "GET" | "POST") {
  try {
    const response = await proxyAdminRequest("/api/admin/hiring/jobs", { method, ...(method === "POST" ? { headers: { "content-type": "application/json" }, body: await request.text() } : {}) });
    return new NextResponse(response.body, { status: response.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (error) { const status = error instanceof AdminAuthError ? error.status : 502; return NextResponse.json({ error: { code: error instanceof AdminAuthError ? error.code : "ADMIN_BACKEND_UNAVAILABLE", message: status === 401 ? "Sign in required." : status === 403 ? "Access denied." : "Hiring jobs are temporarily unavailable." } }, { status }); }
}
export async function GET(request: Request) { return handle(request, "GET"); }
export async function POST(request: Request) { return handle(request, "POST"); }
