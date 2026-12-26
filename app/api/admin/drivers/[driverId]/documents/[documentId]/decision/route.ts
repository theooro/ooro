import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";

export async function POST(request: Request, { params }: { params: Promise<{ driverId: string; documentId: string }> }) {
  try {
    const { driverId, documentId } = await params;
    const response = await proxyAdminRequest(`/api/admin/drivers/${encodeURIComponent(driverId)}/kyc/${encodeURIComponent(documentId)}/decision`, { method: "POST", headers: { "content-type": "application/json" }, body: await request.text() });
    return NextResponse.json(await response.json(), { status: response.status, headers: { "cache-control": "no-store" } });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 502;
    return NextResponse.json({ error: { message: error instanceof AdminAuthError ? "Admin authorization is required" : "Admin backend is unavailable" } }, { status });
  }
}
