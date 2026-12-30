import { MIN_SELF_SERVE_BUDGET_RUPEES } from "@/lib/campaign-policy";
import { getCurrentCampaignPricing } from "@/lib/current-campaign-pricing";
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { webPrisma } from "@/lib/web-prisma";
import { webContext, webOwnerEmail } from "@/lib/web-owner";
import { advertiserCampaignScope } from "@/lib/advertiser-campaign-scope";
import { hasRemovedCampaignTiming } from "@/lib/campaign-draft-validation";
import { withoutCampaignDeliveryDates } from "@/lib/campaign-delivery-presentation";
import { campaignDateWindow, DEFAULT_CAMPAIGN_TIMEZONE } from "@/apps/api/src/domain/campaign-date-window";
import { ADVERTISER_EDITABLE_STATUSES, ADVERTISER_LOCKED_FUNDING, advertiserMetadata, canAdvertiserEdit } from "@/apps/api/src/domain/advertiser-campaign-edit";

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
  if (!input || typeof input !== "object" || Array.isArray(input)) return NextResponse.json({ error: { code: "INVALID_CAMPAIGN", message: "Campaign details are invalid." } }, { status: 422 });
  try {
    const existing = await webPrisma.campaign.findUnique({ where: { id } });
    if (!existing) return NextResponse.json({ error: { message: "Campaign not found" } }, { status: 404 });
    if (existing.userId !== context?.account.id && existing.ownerEmail !== email) return NextResponse.json({ error: { message: "You do not have access to this campaign" } }, { status: 403 });
    if (!canAdvertiserEdit(existing.status, existing.commercialFundingStatus)) return NextResponse.json({ error: { code: "CAMPAIGN_LOCKED", message: "This campaign has been approved or closed. Contact OORO to change it." } }, { status: 409 });
    let dateWindow: ReturnType<typeof campaignDateWindow> | null = null;
    if (input.startDate !== undefined || input.endDate !== undefined) {
      try { dateWindow = campaignDateWindow(input.startDate ?? "", input.endDate ?? "", DEFAULT_CAMPAIGN_TIMEZONE); }
      catch { return NextResponse.json({ error: { code: "CAMPAIGN_DATE_INVALID", message: "Choose valid inclusive campaign dates in Asia/Kolkata." } }, { status: 422 }); }
    }
    const target = input?.metadata?.target;
    const citywide = Boolean(target && typeof target === "object" && (target as Record<string, unknown>).mode === "CITYWIDE");
    if (input.status && input.status !== "DRAFT") return NextResponse.json({ error: { code: "CAMPAIGN_APPROVAL_REQUIRED", message: "Campaigns remain drafts until OORO approves and schedules delivery." } }, { status: 422 });
    const metadataInput = input.metadata && typeof input.metadata === "object" && !Array.isArray(input.metadata) ? input.metadata : {};
    const metadataBudget = (metadataInput as Record<string, unknown>).budget;
    const requestedBudget = input.budget !== undefined ? input.budget : metadataBudget;
    const existingMetadata = existing.metadata && typeof existing.metadata === "object" && !Array.isArray(existing.metadata) ? existing.metadata as Record<string, unknown> : {};
    const budgetToValidate = requestedBudget !== undefined ? requestedBudget : existingMetadata.budget;
    if (budgetToValidate !== undefined && (typeof budgetToValidate !== "number" || !Number.isFinite(budgetToValidate) || budgetToValidate <= 0)) {
      return NextResponse.json({ error: { code: "INVALID_BUDGET", message: "Budget must be a positive number." } }, { status: 422 });
    }
    const isSelfServe = !context?.organization || context.organization.type === "CONSUMER";
    if (isSelfServe) {
      const settings = await webPrisma.forecastSetting.findUnique({ where: { key: "DEFAULT" } });
      const minimumBudget = settings?.minimumSelfServeBudget ?? MIN_SELF_SERVE_BUDGET_RUPEES;
      if (budgetToValidate === undefined || typeof budgetToValidate !== "number" || !Number.isFinite(budgetToValidate) || budgetToValidate < minimumBudget) return NextResponse.json({ error: { code: "MINIMUM_BUDGET", minimumBudget, message: `Minimum OORO campaign budget is ₹${minimumBudget}.` } }, { status: 422 });
    }
    const currentPricing = existing.pricingPlanId ? await getCurrentCampaignPricing(existing.pricingPlanId, context?.organization?.id ?? existing.agencyOrganizationId) : null;
    if (existing.pricingPlanId && !currentPricing) return NextResponse.json({ error: { code: "PRICING_PLAN_CHANGED", message: "The selected pricing plan is no longer active with a usable rate. Review current pricing before continuing." } }, { status: 409 });
    const verifiedPrivate = Boolean(context?.organization && context.organization.verificationStatus === "VERIFIED" && ["BRAND", "AGENCY"].includes(context.organization.type));
    if (currentPricing && ((currentPricing.plan.customerType === "SELF_SERVE" && !currentPricing.plan.isPublic) || (currentPricing.plan.customerType !== "SELF_SERVE" && (!verifiedPrivate || currentPricing.plan.customerType !== context?.organization?.type)))) {
      return NextResponse.json({ error: { code: "PRICING_PLAN_CHANGED", message: "Your account no longer has access to this pricing plan. Contact OORO before continuing." } }, { status: 403 });
    }
    const metadataUpdate: Record<string, unknown> = {
      ...existingMetadata,
      ...advertiserMetadata(metadataInput),
      ...(metadataBudget !== undefined ? { budget: metadataBudget } : {}),
    };
    for (const key of ["goal", "audience", "city", "area", "media", "budget", "currency"] as const) {
      if (input[key] !== undefined) metadataUpdate[key] = input[key];
    }
    const oldPricingSnapshot = existing.pricingSnapshot && typeof existing.pricingSnapshot === "object" && !Array.isArray(existing.pricingSnapshot) ? existing.pricingSnapshot as Record<string, unknown> : {};
    let pricingSnapshot: Record<string, unknown> | undefined;
    let effectiveRate: number | null | undefined;
    let pricingSource: string | null | undefined;
    if (currentPricing) {
      effectiveRate = currentPricing.effectiveRate;
      pricingSource = currentPricing.override ? "ORGANIZATION_OVERRIDE" : existing.pricingSource === "DEFAULT_AGENCY" && currentPricing.plan.customerType === "AGENCY" ? "DEFAULT_AGENCY" : currentPricing.pricingSource;
      pricingSnapshot = {
        ...oldPricingSnapshot,
        customerType: currentPricing.plan.customerType,
        plan: currentPricing.plan.name,
        impressionRate: currentPricing.plan.impressionRate,
        autoDayRate: currentPricing.plan.autoDayRate,
        baseRate: currentPricing.baseRate,
        effectiveRate: currentPricing.effectiveRate,
        overrideId: currentPricing.override?.id ?? null,
      };
      const units = oldPricingSnapshot.units;
      const days = oldPricingSnapshot.days;
      if (currentPricing.plan.customerType === "AGENCY" && typeof units === "number" && Number.isFinite(units) && typeof days === "number" && Number.isFinite(days)) {
        const recalculatedBudget = units * days * currentPricing.effectiveRate;
        pricingSnapshot.total = recalculatedBudget;
        metadataUpdate.budget = recalculatedBudget;
      }
    }
    const campaign = await webPrisma.campaign.update({ where: { id, status: { in: ADVERTISER_EDITABLE_STATUSES }, commercialFundingStatus: { notIn: ADVERTISER_LOCKED_FUNDING } }, data: {
      name: input?.name?.trim() || undefined, description: typeof input?.description === "string" ? input.description : undefined,
      status: input?.status,
      startsAt: dateWindow?.startsAt, endsAt: dateWindow?.endsAt, timezone: dateWindow?.timezone,
      layout: typeof input?.media === "string" ? input.media : undefined,
      campaignCenterLat: citywide ? null : input?.campaignCenterLat, campaignCenterLng: citywide ? null : input?.campaignCenterLng, radiusKm: citywide ? null : input?.radiusKm,
      forecastSnapshot: citywide ? Prisma.DbNull : input?.forecastSnapshot ? JSON.parse(JSON.stringify(input.forecastSnapshot)) : undefined, forecastGeneratedAt: citywide ? null : input?.forecastGeneratedAt ? new Date(input.forecastGeneratedAt) : undefined, forecastExpiresAt: citywide ? null : input?.forecastExpiresAt ? new Date(input.forecastExpiresAt) : undefined, forecastVersion: citywide ? null : input?.forecastVersion, acceptedForecastVersion: citywide ? null : undefined, acceptedForecastAt: citywide ? null : undefined, deliveryTier: input?.deliveryTier,
      effectiveRate, pricingSource, pricingSnapshot: pricingSnapshot ? JSON.parse(JSON.stringify(pricingSnapshot)) : undefined,
      metadata: input.metadata || currentPricing || ["goal", "audience", "city", "area", "media", "budget", "currency"].some((key) => Object.prototype.hasOwnProperty.call(input, key)) ? JSON.parse(JSON.stringify(metadataUpdate)) : undefined,
    } });
    return NextResponse.json({ data: withoutCampaignDeliveryDates(campaign) });
  } catch (error) {
    // The status filter above misses when OORO approves or closes the campaign mid-edit.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return NextResponse.json({ error: { code: "CAMPAIGN_LOCKED", message: "This campaign changed while you were editing. Reload it." } }, { status: 409 });
    return NextResponse.json({ error: { message: "Campaign could not be updated" } }, { status: 503 });
  }
}
