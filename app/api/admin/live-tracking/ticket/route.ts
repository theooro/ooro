import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";
import { liveTrackingUrl } from "@/lib/live-tracking-url";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

/** Exchanges the admin's HttpOnly session for a one-use ticket. The session itself never reaches the page. */
export async function POST() {
  const url = liveTrackingUrl();
  if (!url) return NextResponse.json({ error: { code: "LIVE_TRACKING_DISABLED", message: "Live tracking is not configured" } }, { status: 404, headers: noStore });
  try {
    const response = await proxyAdminRequest("/api/admin/live-tracking/ticket", { method: "POST", redirect: "error" });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.data?.ticket) return NextResponse.json({ error: { code: payload?.error?.code ?? "LIVE_TRACKING_UNAVAILABLE", message: "Live tracking is unavailable" } }, { status: response.ok ? 502 : response.status, headers: noStore });
    return NextResponse.json({ data: { ticket: payload.data.ticket, protocol: payload.data.protocol, url } }, { headers: noStore });
  } catch (error) {
    return NextResponse.json({ error: { code: error instanceof AdminAuthError ? error.code : "ADMIN_BACKEND_UNAVAILABLE", message: "Live tracking is unavailable" } }, { status: error instanceof AdminAuthError ? error.status : 502, headers: noStore });
  }
}
