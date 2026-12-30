import { NextResponse } from "next/server";
import { backendApiUrl } from "@/lib/backend-url";
import { isAcceptedAdminRequestOrigin } from "@/lib/auth/request-origin";
export async function POST(request: Request) {
  if (!isAcceptedAdminRequestOrigin({ origin: request.headers.get("origin"), referer: request.headers.get("referer"), host: request.headers.get("host"), forwardedHost: request.headers.get("x-forwarded-host"), requestOrigin: request.url })) return NextResponse.json({ error: { message: "Same-origin request required" } }, { status: 403 });
  const body = await request.text();
  if (body.length > 8192) return NextResponse.json({ error: { message: "Request too large" } }, { status: 413 });
  try {
    const result = await fetch(`${backendApiUrl()}/api/v1/passenger`, { method: "POST", headers: { "Content-Type": "application/json" }, body, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000) });
    return NextResponse.json(await result.json(), { status: result.status, headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ error: { message: "Passenger support is unavailable. Please retry." } }, { status: 502 }); }
}
