import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";

export async function POST(request: Request, { params }: { params: Promise<{ screenId: string }> }) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return NextResponse.json({ error: { message: "Cross-origin request refused." } }, { status: 403 });
  try {
    const { screenId } = await params;
    const response = await proxyAdminRequest(`/api/admin/displays/${encodeURIComponent(screenId)}/driver-pairing-code`, { method: "POST" });
    return new NextResponse(await response.text(), { status: response.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 502;
    return NextResponse.json({ error: { message: "Unable to issue a driver code." } }, { status });
  }
}
