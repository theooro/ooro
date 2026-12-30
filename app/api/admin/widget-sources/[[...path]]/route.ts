import { isAcceptedAdminRequestOrigin } from "@/lib/auth/request-origin";
import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";
export async function GET(request: Request, context: { params: Promise<{ path?: string[] }> }) { return forward(request, context); }
export async function POST(request: Request, context: { params: Promise<{ path?: string[] }> }) { return forward(request, context); }
async function forward(request: Request, context: { params: Promise<{ path?: string[] }> }) {
  if (request.method !== "GET" && !isAcceptedAdminRequestOrigin({ origin: request.headers.get("origin"), referer: request.headers.get("referer"), host: request.headers.get("host"), forwardedHost: request.headers.get("x-forwarded-host"), requestOrigin: request.url })) return NextResponse.json({ error: { message: "Same-origin request required" } }, { status: 403 });
  const path = (await context.params).path?.join("/") ?? "";
  if (path && !/^[a-f0-9-]{36}\/revoke$/i.test(path)) return NextResponse.json({ error: { message: "Not found" } }, { status: 404 });
  try {
    const result = await proxyAdminRequest(`/api/admin/widget-sources${path ? `/${path}` : ""}`, { method: request.method, headers: { "Content-Type": "application/json" }, ...(request.method === "GET" ? {} : { body: await request.text() }) });
    return NextResponse.json(await result.json(), { status: result.status, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return NextResponse.json({ error: { message: error instanceof AdminAuthError ? error.message : "Widget source service is unavailable" } }, { status: error instanceof AdminAuthError ? error.status : 502 }); }
}
