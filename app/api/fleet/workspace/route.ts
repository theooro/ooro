import { NextResponse } from "next/server";
import { fleetScreenHealth, resolveFleetAccess } from "@/lib/fleet/access";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  const access = await resolveFleetAccess();
  if (!access.ok) return NextResponse.json({ error: { message: access.message } }, { status: access.status, headers: { "cache-control": "no-store" } });
  const vehicles = await webPrisma.vehicle.findMany({
    where: { fleetOrganizationId: access.organization.id },
    select: { id: true, registrationNumber: true, type: true, city: true, status: true, driverId: true, displays: { select: { id: true, name: true, state: true, lastHeartbeatAt: true, lastLocationAt: true, lastLocationAccuracy: true }, orderBy: { name: "asc" } } },
    orderBy: { createdAt: "asc" },
  });
  const screens = vehicles.flatMap(vehicle => vehicle.displays.map(display => ({
    id: display.id,
    name: display.name,
    state: display.state,
    vehicle: { id: vehicle.id, registrationNumber: vehicle.registrationNumber, type: vehicle.type },
    ...fleetScreenHealth(display),
  })));
  return NextResponse.json({ data: {
    fleet: { id: access.organization.id, name: access.organization.name },
    counts: { vehicles: vehicles.length, drivers: new Set(vehicles.map(vehicle => vehicle.driverId)).size, screens: screens.length },
    vehicles: vehicles.map(vehicle => ({ id: vehicle.id, registrationNumber: vehicle.registrationNumber, type: vehicle.type, city: vehicle.city, status: vehicle.status })),
    screens,
    locationPolicy: { coordinatesAvailable: false, message: "Precise fleet locations are withheld until a fleet-specific consent and active-duty policy is established." },
  } }, { headers: { "cache-control": "no-store" } });
}
