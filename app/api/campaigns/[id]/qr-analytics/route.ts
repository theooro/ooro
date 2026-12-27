import { playTotals } from "@/apps/api/src/domain/proof-totals";
import { NextResponse } from "next/server";
import { webPrisma } from "@/lib/web-prisma";
import { webContext, webOwnerEmail } from "@/lib/web-owner";
import { advertiserCampaignScope } from "@/lib/advertiser-campaign-scope";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await webContext();
  const ownerEmail = context?.email ?? await webOwnerEmail();
  if (!ownerEmail) return NextResponse.json({ error: { message: "Sign in to view analytics" } }, { status: 401 });
  const { id } = await params;
  try {
    const scope = context ? await advertiserCampaignScope(context) : { ownerEmail };
    const campaign = await webPrisma.campaign.findFirst({ where: { AND: [{ id }, scope] }, select: { id: true } });
    if (!campaign) return NextResponse.json({ error: { message: "Campaign not found" } }, { status: 404 });
    const [completedPlays, qrScans] = await Promise.all([
      playTotals(webPrisma, { campaignId: id, completed: true, status: "VALID" }).then(total => total.plays),
      webPrisma.qrScan.count({ where: { campaignId: id } }),
    ]);
    return NextResponse.json({ data: { completedPlays, qrScans, scanRate: completedPlays === 0 ? null : (qrScans / completedPlays) * 100 } });
  } catch { return NextResponse.json({ error: { message: "QR analytics unavailable" } }, { status: 503 }); }
}
