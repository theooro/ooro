import { NextResponse } from "next/server";
import { visitorHeaders } from "@/lib/auth/visitor";
import { backendApiUrl } from "@/lib/backend-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const base = backendApiUrl();
  if (!base) return NextResponse.json({ error: { code: "BACKEND_UNAVAILABLE", message: "Applications are temporarily unavailable. Please try again later." } }, { status: 503 });
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 8 * 1024 * 1024) return NextResponse.json({ error: { code: "PAYLOAD_TOO_LARGE", message: "The application upload is too large." } }, { status: 413 });
  const response = await fetch(`${base}/api/public/careers/applications`, {
    method: "POST",
    headers: { "content-type": "application/json", ...visitorHeaders(request.headers) },
    body: await request.text(),
    cache: "no-store",
  }).catch(() => null);
  if (!response) return NextResponse.json({ error: { code: "BACKEND_UNAVAILABLE", message: "Applications are temporarily unavailable. Please try again later." } }, { status: 503 });
  const body = await response.json().catch(() => ({ error: { code: "APPLICATION_FAILED", message: "The application could not be submitted." } }));
  return NextResponse.json(body, { status: response.status, headers: { "cache-control": "no-store" } });
}
