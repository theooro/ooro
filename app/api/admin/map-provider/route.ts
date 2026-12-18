import { NextResponse } from "next/server";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { publicAdminMapProvider, readAdminMapProvider } from "@/lib/admin-map-provider";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdminPermission("device:read");
    return NextResponse.json({ data: publicAdminMapProvider(readAdminMapProvider()) }, { headers: { "cache-control": "no-store" } });
  } catch (cause) {
    return NextResponse.json({ error: { message: cause instanceof AdminAuthError && cause.status === 403 ? "Device access required." : "Sign in to view map configuration." } }, {
      status: cause instanceof AdminAuthError ? cause.status : 502,
      headers: { "cache-control": "no-store" },
    });
  }
}
