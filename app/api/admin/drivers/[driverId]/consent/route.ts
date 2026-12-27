import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";

export async function POST(request: Request, { params }: { params: Promise<{ driverId: string }> }) {
  try {
    const { driverId } = await params;
    const response = await proxyAdminRequest(`/api/admin/drivers/${encodeURIComponent(driverId)}/consent/withdraw`, { method: "POST", headers: { "content-type": "application/json" }, body: await request.text() });
    return new NextResponse(await response.text(), { status: response.status, headers: { "content-type": "application/json" } });
  } catch (error) {
    return NextResponse.json({ error: { message: "The withdrawal could not be recorded." } }, { status: error instanceof AdminAuthError ? error.status : 502 });
  }
}
