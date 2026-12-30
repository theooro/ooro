import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { webPrisma } from "@/lib/web-prisma";
import { webContext, webOwnerEmail } from "@/lib/web-owner";
import { advertiserCampaignScope } from "@/lib/advertiser-campaign-scope";
import { hasRemovedCampaignTiming } from "@/lib/campaign-draft-validation";
import { withoutCampaignDeliveryDates } from "@/lib/campaign-delivery-presentation";
import { campaignDateInTimezone, campaignDateWindow, DEFAULT_CAMPAIGN_TIMEZONE } from "@/apps/api/src/domain/campaign-date-window";
import { MIN_SELF_SERVE_BUDGET_RUPEES } from "@/lib/campaign-policy";

type CampaignPatch = { name?: string; description?: string; goal?: string; audience?: string; city?: string; area?: string; media?: string; budget?: number; currency?: string; metadata?: Record<string, unknown>; status?: "DRAFT"; campaignCenterLat?: number | null; campaignCenterLng?: number | null; radiusKm?: number | null; forecastSnapshot?: Record<string, unknown>; forecastGeneratedAt?: string; forecastExpiresAt?: string; forecastVersion?: string; deliveryTier?: "STANDARD" | "PREMIUM_PLUS"; startDate?: string; endDate?: string };

async function identity() { return webOwnerEmail(); }

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await webContext(); const email = context?.email ?? await identity(); if (!email) return NextResponse.json({ error: { message: "Sign in to view campaigns" } }, { status: 401 });
  const { id } = await params;
  try {
    const campaign = await webPrisma.campaign.findUnique({ where: { id }, include: { creatives: { where: { status: "APPROVED" }, orderBy: { displayOrder: "asc" }, include: { asset: true } } } });
    if (!campaign) return NextResponse.json({ error: { message: "Campaign not found" } }, { status: 404 });
    const scope = context ? await advertiserCampaignScope(context) : { ownerEmail: email };
    const access = await webPrisma.campaign.findFirst({ where: { AND: [{ id }, scope] }, select: { id: true } });
    if (!access) return NextResponse.json({ error: { message: "You do not have access to this campaign" } }, { status: 403 });
    const campaignPublic = withoutCampaignDeliveryDates(campaign);
    const serializable = JSON.parse(JSON.stringify({ ...campaignPublic, pricingSnapshot: campaign.pricingSnapshot ? { customerType: (campaign.pricingSnapshot as Record<string, unknown>).customerType, plan: (campaign.pricingSnapshot as Record<string, unknown>).plan, budget: (campaign.pricingSnapshot as Record<string, unknown>).budget } : null }, (_key, value) => typeof value === "bigint" ? Number(value) : value));
    return NextResponse.json({ data: serializable });
  } catch { return NextResponse.json({ error: { message: "Campaign service unavailable" } }, { status: 503 }); }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await webContext(); const email = context?.email ?? await identity(); if (!email) return NextResponse.json({ error: { message: "Sign in to update campaigns" } }, { status: 401 });
  const { id } = await params; const input = await request.json().catch(() => null) as CampaignPatch | null;
  if (hasRemovedCampaignTiming(input)) return NextResponse.json({ error: { code: "CAMPAIGN_TIMING_REMOVED", message: "Campaign delivery is controlled by approval, state, and authorized quota; campaign dates and daily windows are no longer accepted." } }, { status: 422 });
  try {
    const existing = await webPrisma.campaign.findUnique({ where: { id } });
    if (!existing) return NextResponse.json({ error: { message: "Campaign not found" } }, { status: 404 });
    if (existing.userId !== context?.account.id && existing.ownerEmail !== email) return NextResponse.json({ error: { message: "You do not have access to this campaign" } }, { status: 403 });
    if (input?.budget !== undefined) {
      if (typeof input.budget !== "number" || !Number.isFinite(input.budget) || input.budget <= 0) return NextResponse.json({ error: { message: "Budget must be greater than zero." } }, { status: 422 });
      if (!context?.organization || context.organization.type === "CONSUMER") {
        const settings = await webPrisma.forecastSetting.findUnique({ where: { key: "DEFAULT" } });
        const minimum = settings?.minimumSelfServeBudget ?? MIN_SELF_SERVE_BUDGET_RUPEES;
        if (input.budget < minimum) return NextResponse.json({ error: { code: "MINIMUM_BUDGET", message: `Minimum OORO campaign budget is ₹${minimum}.` } }, { status: 422 });
      }
    }
    const target = input?.metadata?.target;
    const citywide = Boolean(target && typeof target === "object" && (target as Record<string, unknown>).mode === "CITYWIDE");
    const existingMetadata = existing.metadata as Record<string, unknown> | null;
    const requestedMetadata = { ...input?.metadata };
    delete requestedMetadata.budget;
    const existingStartDate = existing.startsAt ? campaignDateInTimezone(existing.startsAt, DEFAULT_CAMPAIGN_TIMEZONE) : undefined;
    const existingEndDate = existing.endsAt ? campaignDateInTimezone(new Date(existing.endsAt.getTime() - 1), DEFAULT_CAMPAIGN_TIMEZONE) : undefined;
    const startDate = input?.startDate ?? existingStartDate;
    const endDate = input?.endDate ?? existingEndDate;
    if ((startDate === undefined) !== (endDate === undefined)) return NextResponse.json({ error: { message: "Choose both a start date and an end date." } }, { status: 422 });
    let dateWindow: ReturnType<typeof campaignDateWindow> | undefined;
    if (startDate && endDate) { try { dateWindow = campaignDateWindow(startDate, endDate, DEFAULT_CAMPAIGN_TIMEZONE); } catch { return NextResponse.json({ error: { message: "Choose valid inclusive campaign dates in Asia/Kolkata." } }, { status: 422 }); } }
    const campaign = await webPrisma.campaign.update({ where: { id }, data: {
      name: input?.name?.trim() || undefined, description: typeof input?.description === "string" ? input.description : undefined,
      startsAt: dateWindow?.startsAt, endsAt: dateWindow?.endsAt, timezone: dateWindow?.timezone,
      status: input?.status,
      layout: typeof input?.media === "string" ? input.media : undefined,
      campaignCenterLat: citywide ? null : input?.campaignCenterLat, campaignCenterLng: citywide ? null : input?.campaignCenterLng, radiusKm: citywide ? null : input?.radiusKm,
      forecastSnapshot: citywide ? Prisma.DbNull : input?.forecastSnapshot ? JSON.parse(JSON.stringify(input.forecastSnapshot)) : undefined, forecastGeneratedAt: citywide ? null : input?.forecastGeneratedAt ? new Date(input.forecastGeneratedAt) : undefined, forecastExpiresAt: citywide ? null : input?.forecastExpiresAt ? new Date(input.forecastExpiresAt) : undefined, forecastVersion: citywide ? null : input?.forecastVersion, acceptedForecastVersion: citywide ? null : undefined, acceptedForecastAt: citywide ? null : undefined, deliveryTier: input?.deliveryTier,
      metadata: input?.metadata || input?.budget !== undefined ? { ...(existingMetadata ?? {}), ...requestedMetadata, ...(input?.goal !== undefined ? { goal: input.goal } : {}), ...(input?.audience !== undefined ? { audience: input.audience } : {}), ...(input?.city !== undefined ? { city: input.city } : {}), ...(input?.area !== undefined ? { area: input.area } : {}), ...(input?.media !== undefined ? { media: input.media } : {}), ...(citywide ? { budget: null } : input?.budget === undefined ? {} : { budget: input.budget }), ...(input?.currency !== undefined ? { currency: input.currency } : {}) } : undefined,
    } });
    return NextResponse.json({ data: withoutCampaignDeliveryDates(campaign) });
  } catch { return NextResponse.json({ error: { message: "Campaign could not be updated" } }, { status: 503 }); }
}
