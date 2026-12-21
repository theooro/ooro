import { NextResponse } from "next/server";
import { AdminAuthError, proxyHiringHrRequest } from "@/lib/auth/backend-session";
type Context = { params: Promise<{ id: string }> };
async function handle(request: Request, context: Context, method: "PATCH" | "DELETE") {
  try {
    const { id } = await context.params;
    const response = await proxyHiringHrRequest(`/api/hr/applications/${encodeURIComponent(id)}`, { method, ...(method === "PATCH" ? { headers: { "content-type": "application/json" }, body: await request.text() } : {}) });
    return new NextResponse(response.body, { status: response.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 502;
    return NextResponse.json({ error: { code: error instanceof AdminAuthError ? error.code : "HR_BACKEND_UNAVAILABLE", message: status === 401 ? "Sign in required." : status === 403 ? "Hiring access denied." : "Hiring action is temporarily unavailable." } }, { status, headers: { "cache-control": "no-store" } });
  }
}
export async function PATCH(request: Request, context: Context) { return handle(request, context, "PATCH"); }
export async function DELETE(request: Request, context: Context) { return handle(request, context, "DELETE"); }
