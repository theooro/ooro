import { NextResponse } from "next/server";
import { backendApiUrl } from "@/lib/backend-url";
import { visitorHeaders } from "@/lib/auth/visitor";

export async function POST(request: Request) {
  const base = backendApiUrl();
  if (!base) return NextResponse.json({ error: { code: "HR_BACKEND_UNAVAILABLE", message: "Hiring sign-in is temporarily unavailable." } }, { status: 502 });
  const response = await fetch(`${base}/api/auth/hr/login`, { method: "POST", headers: { "content-type": "application/json", ...visitorHeaders(request.headers) }, body: await request.text(), cache: "no-store" }).catch(() => null);
  if (!response) return NextResponse.json({ error: { code: "HR_BACKEND_UNAVAILABLE", message: "Hiring sign-in is temporarily unavailable." } }, { status: 502 });
  const payload = await response.json().catch(() => null);
  // No session yet: hiring accounts complete the same second factor as administrators.
  if (!response.ok || !payload?.data?.challengeToken) {
    return NextResponse.json({ error: { code: "HR_SIGN_IN_FAILED", message: response.status >= 500 ? "Hiring sign-in is temporarily unavailable." : "Invalid HR email or password." } }, { status: response.ok ? 502 : response.status });
  }
  return NextResponse.json({ data: payload.data }, { headers: { "cache-control": "no-store" } });
}
