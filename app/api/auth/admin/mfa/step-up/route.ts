import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest, proxyHiringHrRequest } from "@/lib/auth/backend-session";

export async function POST(request: Request) {
  try {
    const init = { method: "POST", headers: { "content-type": "application/json" }, body: await request.text() };
    // Hiring reviewers confirm sensitive actions through the same endpoint.
    const response = await proxyAdminRequest("/api/auth/admin/mfa/step-up", init).catch((error) => {
      if (error instanceof AdminAuthError && error.code === "ADMIN_ACCESS_DENIED") return proxyHiringHrRequest("/api/auth/admin/mfa/step-up", init);
      throw error;
    });
    return new NextResponse(await response.text(), { status: response.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 502;
    return NextResponse.json({ error: { message: "Verification is unavailable. Sign in again." } }, { status });
  }
}
