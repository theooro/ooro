import { NextResponse } from "next/server";
import { saveBackendSession } from "@/lib/auth/backend-session";
import { backendApiUrl } from "@/lib/backend-url";

export async function POST(request: Request) {
  const base = backendApiUrl();
  if (!base) return NextResponse.json({ error: { code: "HR_BACKEND_UNAVAILABLE", message: "Hiring sign-in is temporarily unavailable." } }, { status: 502 });
  const response = await fetch(`${base}/api/auth/hr/login`, { method: "POST", headers: { "content-type": "application/json" }, body: await request.text(), cache: "no-store" }).catch(() => null);
  if (!response) return NextResponse.json({ error: { code: "HR_BACKEND_UNAVAILABLE", message: "Hiring sign-in is temporarily unavailable." } }, { status: 502 });
  const payload = await response.json().catch(() => null) as { data?: { accessToken?: string; refreshToken?: string; user?: { role?: string } }; error?: { message?: string } } | null;
  if (!response.ok || !payload?.data?.accessToken || !payload.data.refreshToken || payload.data.user?.role !== "HR") {
    return NextResponse.json({ error: { code: "HR_SIGN_IN_FAILED", message: response.status >= 500 ? "Hiring sign-in is temporarily unavailable." : "Invalid HR email or password." } }, { status: response.ok ? 502 : response.status });
  }
  await saveBackendSession({ accessToken: payload.data.accessToken, refreshToken: payload.data.refreshToken });
  return NextResponse.json({ data: { signedIn: true } }, { headers: { "cache-control": "no-store" } });
}
