import { NextRequest, NextResponse } from "next/server";
import { AdminAuthError, getAuthenticatedAdmin } from "@/lib/auth/backend-session";
import { sameOriginRedirect } from "@/lib/auth/same-origin-redirect";

import { safeStaffReturnPath } from "@/lib/auth/safe-staff-return";
export async function GET(request: NextRequest) {
  const target = safeStaffReturnPath(request.nextUrl.searchParams.get("next"));
  try {
    // Route handlers can set the refreshed, sealed HttpOnly cookie.
    await getAuthenticatedAdmin();
    return sameOriginRedirect(target, request);
  } catch (error) {
    if (error instanceof AdminAuthError && error.status === 502) {
      return new NextResponse("Authentication service is unavailable. Your session was not removed; please retry.", { status: 503, headers: { "cache-control": "no-store" } });
    }
    const response = sameOriginRedirect(`/admin/login?${new URLSearchParams({ next: target })}`, request);

    response.headers.set("cache-control", "no-store");
    return response;
  }
}
