import { NextResponse } from "next/server";
import { AdminAuthError, proxyHiringHrRequest } from "@/lib/auth/backend-session";
export const dynamic = "force-dynamic";
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const response = await proxyHiringHrRequest(`/api/hr/applications/${encodeURIComponent(id)}/resume`);
    const headers = new Headers(response.ok
      ? { "cache-control": "private, no-store", "content-type": "application/pdf", "content-disposition": 'attachment; filename="resume.pdf"' }
      : { "cache-control": "no-store", "content-type": "application/json" });
    return new NextResponse(response.body, { status: response.status, headers });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 502;
    return NextResponse.json({ error: { code: error instanceof AdminAuthError ? error.code : "HR_BACKEND_UNAVAILABLE", message: status === 401 ? "Sign in required." : status === 403 ? "Hiring access denied." : "Resume download is temporarily unavailable." } }, { status, headers: { "cache-control": "no-store" } });
  }
}
