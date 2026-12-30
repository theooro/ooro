import { NextResponse } from "next/server";
import { webContext } from "@/lib/web-owner";
import { webPrisma } from "@/lib/web-prisma";
import { getDisplayConnectivity } from "@/apps/api/src/domain/display-health";

export async function GET() {
  try {
    const context = await webContext();
    if (!context) return NextResponse.json({ error: { message: "Sign in to view your fleet." } }, { status: 401 });
    if (context.account.accountType !== "NETWORK" || context.organization?.type !== "NETWORK" || context.organization.verificationStatus !== "VERIFIED" || context.membership?.role !== "OWNER" || !context.account.onboardingData || typeof context.account.onboardingData !== "object" || Array.isArray(context.account.onboardingData) || context.account.onboardingData.role !== "FLEET_OPERATOR") return NextResponse.json({ error: { message: "A verified fleet owner account is required." } }, { status: 403 });
    const vehicles = await webPrisma.fleetVehicle.findMany({ where: { organizationId: context.organization.id }, select: { vehicle: { select: { id: true, registrationNumber: true, type: true, city: true, displays: { where: { state: { notIn: ["DISABLED", "DELETED"] } }, select: { id: true, name: true, lastHeartbeatAt: true, lastLocationAt: true, lastLocationAccuracy: true } } } } }, orderBy: { createdAt: "asc" } });
    const now = new Date();
    return NextResponse.json({ data: { name: context.organization.name, vehicles: vehicles.map(({ vehicle }) => ({ ...vehicle, displays: vehicle.displays.map(display => ({ ...display, connectivity: getDisplayConnectivity(display.lastHeartbeatAt ?? undefined, now), gpsState: !display.lastLocationAt || display.lastLocationAt > now ? "UNAVAILABLE" : now.getTime() - display.lastLocationAt.getTime() <= 600_000 ? "RECENT" : "STALE" })) })) } }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: { message: "Fleet information is temporarily unavailable." } }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
