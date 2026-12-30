import { NextResponse } from "next/server";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";
export const dynamic = "force-dynamic";
const fail = (e: unknown, message: string) => NextResponse.json({ error: { code: e instanceof AdminAuthError ? e.code : "ADMIN_ERROR", message: e instanceof AdminAuthError ? "Admin access required" : message } }, { status: e instanceof AdminAuthError ? e.status : 500 });
export async function GET() { try { await requireAdminPermission("admin:write"); const [plans, overrides] = await Promise.all([webPrisma.pricingPlan.findMany({ where: { active: true }, orderBy: [{ customerType: "asc" }, { commitmentMonths: "asc" }] }), webPrisma.organizationPricingOverride.findMany({ include: { organization: true, pricingPlan: true }, orderBy: { effectiveFrom: "desc" } })]); return NextResponse.json({ data: { plans, overrides } }); } catch (e) { return fail(e, "Unable to load pricing"); } }
export async function POST(request: Request) {
  try {
    const actor = await requireAdminPermission("admin:write", { freshMfa: true });
    const body = await request.json() as { organizationId?: string; pricingPlanId?: string; customRate?: number; effectiveFrom?: string; effectiveUntil?: string };
    const effectiveFrom = body.effectiveFrom ? new Date(body.effectiveFrom) : new Date();
    const effectiveUntil = body.effectiveUntil ? new Date(body.effectiveUntil) : null;
    if (!body.organizationId || !body.pricingPlanId || !Number.isSafeInteger(Number(body.customRate)) || Number(body.customRate) < 0 || Number.isNaN(effectiveFrom.getTime()) || (effectiveUntil && Number.isNaN(effectiveUntil.getTime())) || (effectiveUntil && effectiveUntil <= effectiveFrom)) {
      return NextResponse.json({ error: { code: "INVALID_REQUEST", message: "Organization, plan, a non-negative whole-number rate and valid effective dates are required" } }, { status: 422 });
    }
    const override = await webPrisma.$transaction(async (tx) => {
      const created = await tx.organizationPricingOverride.create({ data: { organizationId: body.organizationId!, pricingPlanId: body.pricingPlanId!, customRate: Number(body.customRate), effectiveFrom, effectiveUntil } });
      await tx.auditLog.create({ data: {
        actorId: actor.userId,
        actorRole: actor.role,
        action: "ORGANIZATION_PRICING_OVERRIDE_CREATED",
        entityType: "OrganizationPricingOverride",
        entityId: created.id,
        after: { changedFields: ["organizationId", "pricingPlanId", "customRate", "effectiveFrom", "effectiveUntil"], values: { organizationId: created.organizationId, pricingPlanId: created.pricingPlanId, customRate: created.customRate, effectiveFrom: created.effectiveFrom.toISOString(), effectiveUntil: created.effectiveUntil?.toISOString() ?? null } },
        requestId: request.headers.get("x-request-id") ?? undefined,
      } });
      return created;
    });
    return NextResponse.json({ data: override }, { status: 201 });
  } catch (e) { return fail(e, "Unable to save pricing override"); }
}
