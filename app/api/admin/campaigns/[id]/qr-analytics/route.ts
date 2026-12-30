import { playTotals } from "@/apps/api/src/domain/proof-totals";
import { NextResponse } from "next/server";
import { requireAdminPermission, AdminAuthError } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdminPermission("campaign:read");
    const { id } = await params;
    const [completedPlays, qrScans] = await Promise.all([
      playTotals(webPrisma, { campaignId: id, completed: true, status: "VALID" }).then(total => total.plays),
      webPrisma.qrScan.count({ where: { campaignId: id } }),
    ]);
    return NextResponse.json({ data: { completedPlays, qrScans, scanRate: completedPlays === 0 ? null : (qrScans / completedPlays) * 100 } });
  } catch (error) {
    return NextResponse.json({ error: { message: error instanceof AdminAuthError ? "Admin access required" : "QR analytics unavailable" } }, { status: error instanceof AdminAuthError ? error.status : 503 });
  }
}
