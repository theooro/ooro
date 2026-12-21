import { NextResponse } from "next/server";
import { AdminAuthError, proxyHiringHrRequest } from "@/lib/auth/backend-session";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const response = await proxyHiringHrRequest(`/api/hr/applications${url.search}`);
    return new NextResponse(response.body, { status: response.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 502;
    return NextResponse.json({ error: { code: error instanceof AdminAuthError ? error.code : "HR_BACKEND_UNAVAILABLE", message: status === 401 ? "Sign in required." : status === 403 ? "Hiring access denied." : "Hiring data is temporarily unavailable." } }, { status, headers: { "cache-control": "no-store" } });
  }
}
