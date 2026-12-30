import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";
const patchSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  autoDayRate: z.number().int().nonnegative().nullable().optional(),
  impressionRate: z.number().int().nonnegative().nullable().optional(),
  isPublic: z.boolean().optional(),
  active: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireAdminPermission("admin:write", { freshMfa: true });
    const { id } = await context.params;
    const parsed = patchSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_PRICING", message: "Enter valid non-negative whole-number rates and plan details." } }, { status: 422 });
    const current = await webPrisma.pricingPlan.findUnique({ where: { id } });
    if (!current) return NextResponse.json({ error: { code: "PRICING_PLAN_NOT_FOUND", message: "Pricing plan not found." } }, { status: 404 });
    const changes = parsed.data;
    const before = Object.fromEntries(Object.keys(changes).map((key) => [key, current[key as keyof typeof current]]));
    const after = Object.fromEntries(Object.keys(changes).map((key) => [key, changes[key as keyof typeof changes]]));
    const updated = await webPrisma.$transaction(async (tx) => {
      const plan = await tx.pricingPlan.update({ where: { id }, data: changes });
      await tx.auditLog.create({ data: {
        actorId: actor.userId,
        actorRole: actor.role,
        action: "PRICING_PLAN_UPDATED",
        entityType: "PricingPlan",
        entityId: id,
        before: { changedFields: Object.keys(changes), values: before },
        after: { changedFields: Object.keys(changes), values: after },
        requestId: request.headers.get("x-request-id") ?? undefined,
      } });
      return plan;
    });
    return NextResponse.json({ data: updated }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 500;
    return NextResponse.json({ error: { code: error instanceof AdminAuthError ? error.code : "PRICING_UPDATE_FAILED", message: status === 401 ? "Sign in required." : status === 403 ? "Access denied." : "Pricing plan could not be updated." } }, { status });
  }
}
