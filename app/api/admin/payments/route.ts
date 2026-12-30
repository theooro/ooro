import { NextResponse } from "next/server";
import { listAwaitingPayment, PAYMENT_ROLES } from "@/apps/api/src/domain/campaign-payment";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const admin = await requireAdminPermission("finance:read");
    const query = new URL(request.url).searchParams;
    const { campaigns, total } = await listAwaitingPayment(webPrisma, { search: query.get("search") ?? undefined, skip: Math.max(0, Math.floor(Number(query.get("skip")) || 0)) });
    const pending = new Set((await webPrisma.paymentRequest.findMany({ where: { status: "PENDING", campaignId: { in: campaigns.map(item => item.id) } }, select: { campaignId: true } })).map(item => item.campaignId));
    return NextResponse.json({ data: campaigns.map(item => ({ ...item, awaitingConfirmation: pending.has(item.id) })), total, canRecord: PAYMENT_ROLES.includes(admin.role) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 503;
    return NextResponse.json({ error: { message: status === 503 ? "Payments are unavailable" : "Finance access required" } }, { status });
  }
}
