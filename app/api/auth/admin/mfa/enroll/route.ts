import { NextResponse } from "next/server";
import { backendApiUrl } from "@/lib/backend-url";

/** Exchanges an enrolment code for the authenticator secret. No session is created here. */
export async function POST(request: Request) {
  const unavailable = () => NextResponse.json({ error: { code: "ADMIN_BACKEND_UNAVAILABLE", message: "We couldn't sign you in right now. Please try again." } }, { status: 502 });
  const base = backendApiUrl();
  if (!base) return unavailable();
  const response = await fetch(`${base}/api/auth/admin/mfa/enroll`, { method: "POST", headers: { "content-type": "application/json" }, body: await request.text(), cache: "no-store" }).catch(() => null);
  if (!response) return unavailable();
  const payload = await response.json().catch(() => null);
  if (!response.ok) return NextResponse.json({ error: { code: payload?.error?.code, message: payload?.error?.message || "That code was not accepted." } }, { status: response.status });
  if (!payload?.data?.secret) return unavailable();
  return NextResponse.json({ data: payload.data }, { headers: { "cache-control": "no-store" } });
}
