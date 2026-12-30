import { NextResponse } from "next/server";
import { findCampaignClients } from "@/apps/api/src/domain/campaign-client";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdminPermission("campaign:create");
    const query = new URL(request.url).searchParams;
    const skip = Math.max(0, Number(query.get("skip")) || 0);
    const { clients, total } = await findCampaignClients(webPrisma, { search: query.get("search") ?? undefined, skip: Math.floor(skip) });
    return NextResponse.json({ data: clients, total });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 500;
    return NextResponse.json({ error: { message: status === 500 ? "Client list unavailable" : "Admin access required" } }, { status });
  }
}
