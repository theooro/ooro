import { NextResponse } from "next/server";
import { saveBackendSession } from "@/lib/auth/backend-session";
import { backendApiUrl } from "@/lib/backend-url";

/** Second sign-in step. The session cookie is set only after the API accepts the code. */
export async function POST(request: Request) {
  const unavailable = () => NextResponse.json({ error: { code: "ADMIN_BACKEND_UNAVAILABLE", message: "We couldn't sign you in right now. Please try again." } }, { status: 502 });
  const base = backendApiUrl();
  if (!base) return unavailable();
  const response = await fetch(`${base}/api/auth/admin/mfa/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: await request.text(), cache: "no-store" }).catch(() => null);
  if (!response) return unavailable();
  const payload = await response.json().catch(() => null);
  if (!response.ok) return NextResponse.json({ error: { code: payload?.error?.code, message: payload?.error?.message || "That code was not accepted." } }, { status: response.status });
  const data = payload?.data;
  if (!data?.accessToken || !data.refreshToken || !data.user) return unavailable();
  await saveBackendSession({ accessToken: data.accessToken, refreshToken: data.refreshToken });
  return NextResponse.json({ data: { user: data.user, recoveryCodes: data.recoveryCodes } }, { headers: { "cache-control": "no-store" } });
}
