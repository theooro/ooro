import { NextResponse } from "next/server";
import { AdminAuthError, getAuthenticatedAdmin, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";
import { MIN_SELF_SERVE_BUDGET_RUPEES } from "@/lib/campaign-policy";
const defaults = { averageRidesPerDay: 12, averagePassengersPerRide: 2, fallbackActiveAutoFactor: 0.6, minimumSelfServeBudget: MIN_SELF_SERVE_BUDGET_RUPEES, forecastTtlMinutes: 15, inventoryHoldMinutes: 15 };
const fail = (e: unknown, message: string) => NextResponse.json({ error: { message: e instanceof AdminAuthError ? "Admin access required" : message } }, { status: e instanceof AdminAuthError ? e.status : 500 });
export async function GET() { try { await getAuthenticatedAdmin(); return NextResponse.json({ data: await webPrisma.forecastSetting.findUnique({ where: { key: "DEFAULT" } }) ?? defaults }); } catch (e) { return fail(e, "Forecast settings unavailable"); } }
export async function PATCH(request: Request) {
  try {
    const actor = await requireAdminPermission("admin:write");
    const body = await request.json() as Partial<typeof defaults>;
    const values = {
      averageRidesPerDay: Number(body.averageRidesPerDay), averagePassengersPerRide: Number(body.averagePassengersPerRide),
      fallbackActiveAutoFactor: Number(body.fallbackActiveAutoFactor), minimumSelfServeBudget: Number(body.minimumSelfServeBudget),
      forecastTtlMinutes: Number(body.forecastTtlMinutes), inventoryHoldMinutes: Number(body.inventoryHoldMinutes),
    };
    if (!Number.isInteger(values.averageRidesPerDay) || values.averageRidesPerDay < 1 || !Number.isInteger(values.averagePassengersPerRide) || values.averagePassengersPerRide < 1 || !Number.isFinite(values.fallbackActiveAutoFactor) || values.fallbackActiveAutoFactor <= 0 || values.fallbackActiveAutoFactor > 1 || !Number.isInteger(values.minimumSelfServeBudget) || values.minimumSelfServeBudget < MIN_SELF_SERVE_BUDGET_RUPEES || !Number.isInteger(values.forecastTtlMinutes) || values.forecastTtlMinutes < 1 || !Number.isInteger(values.inventoryHoldMinutes) || values.inventoryHoldMinutes < 1) {
      return NextResponse.json({ error: { message: `Enter valid positive assumptions; minimum budget must be at least ₹${MIN_SELF_SERVE_BUDGET_RUPEES}.` } }, { status: 422 });
    }
    const existing = await webPrisma.forecastSetting.findUnique({ where: { key: "DEFAULT" } });
    const beforeValues = existing ? Object.fromEntries(Object.keys(values).map((key) => [key, existing[key as keyof typeof existing]])) : defaults;
    const changedFields = Object.keys(values).filter((key) => beforeValues[key as keyof typeof values] !== values[key as keyof typeof values]);
    const saved = await webPrisma.$transaction(async (tx) => {
      const setting = await tx.forecastSetting.upsert({
        where: { key: "DEFAULT" },
        update: { ...values, updatedBy: actor.userId },
        create: { key: "DEFAULT", ...values, updatedBy: actor.userId },
      });
      if (changedFields.length) {
        await tx.auditLog.create({ data: {
          actorId: actor.userId,
          actorRole: actor.role,
          action: "FORECAST_SETTINGS_UPDATED",
          entityType: "ForecastSetting",
          entityId: setting.id,
          before: { changedFields, values: Object.fromEntries(changedFields.map((key) => [key, beforeValues[key as keyof typeof values]])) },
          after: { changedFields, values: Object.fromEntries(changedFields.map((key) => [key, values[key as keyof typeof values]])) },
          requestId: request.headers.get("x-request-id") ?? undefined,
        } });
      }
      return setting;
    });
    return NextResponse.json({ data: saved });
  } catch (e) { return fail(e, "Forecast settings could not be saved"); }
}
