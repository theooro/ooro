import { MIN_SELF_SERVE_BUDGET_RUPEES } from "@/lib/campaign-policy";
import { getCurrentCampaignPricing } from "@/lib/current-campaign-pricing";
import { NextResponse } from "next/server";
import { validateCampaignContinuation } from "@/apps/api/src/domain/campaign-transition";
import { webPrisma } from "@/lib/web-prisma";
import { webContext, webOwnerEmail } from "@/lib/web-owner";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ownerEmail = await webOwnerEmail();
  if (!ownerEmail) return NextResponse.json({ error: { message: "Sign in to continue this campaign" } }, { status: 401 });
  const { id } = await params;
  try {
    const campaign = await webPrisma.campaign.findFirst({ where: { id, ownerEmail }, include: { creatives: { where: { status: "APPROVED" }, include: { asset: true }, take: 1 }, assignments: { where: { active: true }, select: { id: true } } } });
    if (!campaign) return NextResponse.json({ error: { message: "Campaign not found" } }, { status: 404 });
    if (campaign.status === "SCHEDULED") return NextResponse.json({ error: { code: "LEGACY_SCHEDULE_REVIEW_REQUIRED", message: "This legacy scheduled campaign was not converted. An administrator must review its approval, funding, assignment, and quota before changing state." } }, { status: 409 });
    if (campaign.status === "ACTIVE") return NextResponse.json({ error: { code: "ADMIN_STATE_REQUIRED", message: "Campaign delivery is controlled by OORO approval and campaign state." } }, { status: 409 });
    const context = await webContext();
    const campaignMetadata = campaign.metadata && typeof campaign.metadata === "object" && !Array.isArray(campaign.metadata) ? campaign.metadata as Record<string, unknown> : {};
    const isSelfServe = !context?.organization || context.organization.type === "CONSUMER";
    if (campaign.pricingSource === "PUBLIC_SELF_SERVE" || isSelfServe) {
      const settings = await webPrisma.forecastSetting.findUnique({ where: { key: "DEFAULT" } });
      const minimumBudget = settings?.minimumSelfServeBudget ?? MIN_SELF_SERVE_BUDGET_RUPEES;
      const budget = campaignMetadata.budget;
      if (typeof budget !== "number" || !Number.isFinite(budget) || budget < minimumBudget) return NextResponse.json({ error: { code: "MINIMUM_BUDGET", minimumBudget, message: `Minimum OORO campaign budget is ₹${minimumBudget}.` } }, { status: 422 });
      return NextResponse.json({ error: { code: "OPERATIONAL_APPROVAL_REQUIRED", message: "This campaign requires OORO operations approval before inventory can be reserved." } }, { status: 409 });
    }
    if (campaign.pricingPlanId && campaign.status !== "SCHEDULED" && campaign.status !== "ACTIVE") {
      const currentPricing = await getCurrentCampaignPricing(campaign.pricingPlanId, context?.organization?.id ?? campaign.agencyOrganizationId);
      if (!currentPricing || currentPricing.effectiveRate !== campaign.effectiveRate) {
        return NextResponse.json({ error: { code: "PRICING_CHANGED", message: "Pricing changed since this draft was saved. Save the draft again to refresh its current rate before continuing." } }, { status: 409 });
      }
    }
    const metadata = campaign.metadata && typeof campaign.metadata === "object" && !Array.isArray(campaign.metadata) ? campaign.metadata as Record<string, unknown> : {};
    const validationError = validateCampaignContinuation({ status: campaign.status, hasCreative: Boolean(campaign.creatives[0]?.asset), activeDisplayCount: campaign.assignments.length, budget: metadata.budget });
    if (validationError) return NextResponse.json({ error: { message: validationError } }, { status: 422 });
    const updated = await webPrisma.campaign.update({ where: { id: campaign.id }, data: { status: "READY" } });
    return NextResponse.json({ data: { id: updated.id, status: updated.status, name: updated.name, transition: "READY_FOR_OORO_REVIEW", deliveryQueued: false } });
  } catch { return NextResponse.json({ error: { message: "Campaign could not continue" } }, { status: 503 }); }
}
