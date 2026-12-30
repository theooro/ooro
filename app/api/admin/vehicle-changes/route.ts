import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";

export async function GET(request: Request) {
  try {
    const skip = new URL(request.url).searchParams.get("skip") ?? "0";
    const response = await proxyAdminRequest(`/api/admin/network/vehicle-changes?skip=${encodeURIComponent(skip)}`);
    return NextResponse.json(await response.json(), { status: response.status, headers: { "cache-control": "no-store" } });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 502;
    return NextResponse.json({ error: { message: error instanceof AdminAuthError ? "Admin authorization is required" : "Admin backend is unavailable" } }, { status });
  }
}
