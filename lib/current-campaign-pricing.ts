import { webPrisma } from "@/lib/web-prisma";

export async function getCurrentCampaignPricing(pricingPlanId: string, organizationId: string | null, now = new Date()) {
  const plan = await webPrisma.pricingPlan.findFirst({
    where: { id: pricingPlanId, active: true },
  });
  if (!plan) return null;
  const override = organizationId ? await webPrisma.organizationPricingOverride.findFirst({
    where: {
      organizationId,
      pricingPlanId,
      effectiveFrom: { lte: now },
      OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
    },
    orderBy: { effectiveFrom: "desc" },
  }) : null;
  const baseRate = plan.customerType === "SELF_SERVE" ? plan.impressionRate : plan.autoDayRate;
  const effectiveRate = override?.customRate ?? baseRate;
  if (effectiveRate === null || effectiveRate === undefined) return null;
  return {
    plan,
    baseRate,
    effectiveRate,
    override,
    pricingSource: override ? "ORGANIZATION_OVERRIDE" : plan.customerType === "SELF_SERVE" ? "PUBLIC_SELF_SERVE" : "VERIFIED_PLAN",
  };
}
