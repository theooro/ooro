import { isDeepStrictEqual } from "node:util";
import { fleetRequestTypes } from "@/apps/api/src/domain/fleet-requests";
import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveFleetAccess } from "@/lib/fleet/access";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";
const detailsSchema = z.object({
  description: z.string().trim().min(10).max(1000),
  vehicleId: z.string().uuid().optional(),
  displayId: z.string().uuid().optional(),
}).strict();
const requestSchema = z.object({
  requestType: z.enum(fleetRequestTypes),
  idempotencyKey: z.string().uuid(),
  details: detailsSchema,
});
const error = (message: string, status: number) => NextResponse.json({ error: { message } }, { status, headers: { "cache-control": "no-store" } });

export async function GET() {
  const access = await resolveFleetAccess();
  if (!access.ok) return error(access.message, access.status);
  const requests = await webPrisma.fleetRequest.findMany({
    where: { organizationId: access.organization.id },
    select: { id: true, requestType: true, status: true, details: true, reviewNotes: true, scheduledFor: true, completedAt: true, createdAt: true, updatedAt: true, history: { select: { fromStatus: true, toStatus: true, note: true, actorType: true, createdAt: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return NextResponse.json({ data: requests }, { headers: { "cache-control": "no-store" } });
}

export async function POST(request: Request) {
  const access = await resolveFleetAccess();
  if (!access.ok) return error(access.message, access.status);
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Provide a valid request type, description, and idempotency key.", 422);
  const input = parsed.data;
  if (input.details.vehicleId) {
    const vehicle = await webPrisma.vehicle.findFirst({ where: { id: input.details.vehicleId, fleetOrganizationId: access.organization.id }, select: { id: true } });
    if (!vehicle) return error("The selected vehicle is not assigned to this fleet.", 404);
  }
  if (input.details.displayId) {
    const display = await webPrisma.display.findFirst({ where: { id: input.details.displayId, vehicle: { fleetOrganizationId: access.organization.id } }, select: { id: true } });
    if (!display) return error("The selected screen is not assigned to this fleet.", 404);
  }
  const existing = await webPrisma.fleetRequest.findUnique({ where: { organizationId_idempotencyKey: { organizationId: access.organization.id, idempotencyKey: input.idempotencyKey } }, select: { id: true, status: true, requestType: true, details: true } });
  if (existing && (existing.requestType !== input.requestType || !isDeepStrictEqual(existing.details, input.details))) return error("This retry key belongs to a different request. Review your request history.", 409);
  if (existing) return NextResponse.json({ data: { id: existing.id, status: existing.status, duplicate: true } }, { status: 200, headers: { "cache-control": "no-store" } });
  try {
    const created = await webPrisma.$transaction(async tx => {
      const row = await tx.fleetRequest.create({ data: { organizationId: access.organization.id, submittedByAccountId: access.account.id, idempotencyKey: input.idempotencyKey, requestType: input.requestType, details: input.details } });
      await tx.fleetRequestHistory.create({ data: { requestId: row.id, toStatus: "SUBMITTED", actorType: "FLEET_ACCOUNT", actorAccountId: access.account.id } });
      return row;
    });
    return NextResponse.json({ data: { id: created.id, status: created.status, duplicate: false } }, { status: 201, headers: { "cache-control": "no-store" } });
  } catch (cause) {
    if (typeof cause === "object" && cause && "code" in cause && cause.code === "P2002") {
      const duplicate = await webPrisma.fleetRequest.findUnique({ where: { organizationId_idempotencyKey: { organizationId: access.organization.id, idempotencyKey: input.idempotencyKey } }, select: { id: true, status: true, requestType: true, details: true } });
      if (duplicate && (duplicate.requestType !== input.requestType || !isDeepStrictEqual(duplicate.details, input.details))) return error("This retry key belongs to a different request. Review your request history.", 409);
      if (duplicate) return NextResponse.json({ data: { id: duplicate.id, status: duplicate.status, duplicate: true } }, { status: 200, headers: { "cache-control": "no-store" } });
    }
    throw cause;
  }
}
