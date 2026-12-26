import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest, requireAdminPermission } from "@/lib/auth/backend-session";

/** Forwards account management calls. The API decides whether the caller is the owner. */
export async function proxyAccountRequest(request: Request, path: string) {
  try {
    await requireAdminPermission("admin-users:manage");
    const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.text();
    const response = await proxyAdminRequest(path, { method: request.method, body: body || undefined, headers: body ? { "content-type": "application/json" } : undefined });
    return new NextResponse(await response.text(), { status: response.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 502;
    return NextResponse.json({ data: null, error: { message: status === 502 ? "Account service is unavailable." : "Access denied" } }, { status });
  }
}
