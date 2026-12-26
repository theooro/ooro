import { NextResponse } from "next/server";
import { webPrisma } from "@/lib/web-prisma";
import { webContext, webOwnerEmail } from "@/lib/web-owner";
import { advertiserCampaignScope } from "@/lib/advertiser-campaign-scope";
import { campaignFleet } from "@/apps/api/src/domain/campaign-fleet";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await webContext(); const ownerEmail = context?.email ?? await webOwnerEmail(); if (!ownerEmail) return NextResponse.json({ error: { message: "Sign in to view delivery" } }, { status: 401 });
  const { id } = await params;
  try {
    const scope = context ? await advertiserCampaignScope(context) : { ownerEmail };
    const campaign = await webPrisma.campaign.findFirst({ where: { AND: [{ id }, scope] }, select: { id: true, status: true, forecastSnapshot: true } });
    if (!campaign) return NextResponse.json({ error: { message: "Campaign not found" } }, { status: 404 });
    const proofSummary = await webPrisma.proofOfPlay.aggregate({ where: { campaignId: id, status: "VALID" }, _count: { _all: true }, _max: { playbackEndedAt: true } });
    const snapshot = campaign.forecastSnapshot && typeof campaign.forecastSnapshot === "object" ? campaign.forecastSnapshot as Record<string, unknown> : {};
    const target = Number(snapshot.targetDelivery ?? (snapshot.campaignDeliveryTarget && typeof snapshot.campaignDeliveryTarget === "object" ? (snapshot.campaignDeliveryTarget as Record<string, unknown>).high : 0)) || 0;
    const verifiedPlays = proofSummary._count._all;
    const progress = target > 0 ? Math.min(100, Math.round((verifiedPlays / target) * 100)) : 0;
    const fleet = await campaignFleet(webPrisma, id);
    return NextResponse.json({ data: [], fleet, summary: { campaignId: id, status: campaign.status, verifiedPlays, estimatedPassengerImpressions: Number(snapshot.estimatedImpressionsHigh ?? 0) || 0, targetImpressions: target, deliveryProgressPercent: progress, lastDeliveryAt: proofSummary._max.playbackEndedAt } });
  } catch { return NextResponse.json({ error: { message: "Delivery status unavailable" } }, { status: 503 }); }
}
