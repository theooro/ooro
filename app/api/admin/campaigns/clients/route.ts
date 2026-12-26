import { NextResponse } from "next/server";
import { findCampaignClients } from "@/apps/api/src/domain/campaign-client";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdminPermission("campaign:create");
    const search = new URL(request.url).searchParams.get("search") ?? undefined;
    return NextResponse.json({ data: await findCampaignClients(webPrisma, { search }) });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 500;
    return NextResponse.json({ error: { message: status === 500 ? "Client list unavailable" : "Admin access required" } }, { status });
  }
}
