import { NextResponse } from "next/server";
import { inventorySummary } from "@/apps/api/src/domain/inventory-summary";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdminPermission("campaign:read");
    const query = new URL(request.url).searchParams;
    return NextResponse.json({ data: await inventorySummary(webPrisma, { city: query.get("city")?.trim() || undefined, skip: Math.max(0, Math.floor(Number(query.get("skip")) || 0)) }) });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 500;
    return NextResponse.json({ error: { code: "ADMIN_ERROR", message: status === 500 ? "Unable to load inventory" : "Admin access required" } }, { status });
  }
}
