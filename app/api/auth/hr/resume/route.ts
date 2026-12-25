import { NextRequest, NextResponse } from "next/server";
import { AdminAuthError, getAuthenticatedHiringHr } from "@/lib/auth/backend-session";
import { sameOriginRedirect } from "@/lib/auth/same-origin-redirect";
export async function GET(request: NextRequest) {
  try { await getAuthenticatedHiringHr(); return sameOriginRedirect("/hr", request); }
  catch (error) {
    if (error instanceof AdminAuthError && error.status === 502) return new NextResponse("Hiring authentication unavailable. Please retry.", { status: 503, headers: { "cache-control": "no-store" } });
    return sameOriginRedirect(error instanceof AdminAuthError && error.status === 403 ? "/unauthorized" : "/hr/login", request);
  }
}
