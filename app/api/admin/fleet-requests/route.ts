import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";
import { canTransitionFleetRequest, fleetRequestStatuses } from "@/apps/api/src/domain/fleet-requests";

export const dynamic = "force-dynamic";
const statusSchema = z.enum(fleetRequestStatuses);
const fail = (cause: unknown, message: string) => NextResponse.json({ error: { message: cause instanceof AdminAuthError ? "Operations access required." : message } }, { status: cause instanceof AdminAuthError ? cause.status : 500, headers: { "cache-control": "no-store" } });

export async function GET(request: Request) {
  try {
    await requireAdminPermission("operations:write");
    const params = new URL(request.url).searchParams;
    const status = params.get("status");
    if (status && !statusSchema.safeParse(status).success) return NextResponse.json({ error: { message: "Invalid request status filter." } }, { status: 422 });
    const skip = Math.max(0, Math.floor(Number(params.get("skip")) || 0));
    const total = await webPrisma.fleetRequest.count({ where: status ? { status } : {} });
    const rows = await webPrisma.fleetRequest.findMany({
      skip,
      where: status ? { status } : {},
      select: { id: true, organizationId: true, requestType: true, status: true, details: true, reviewNotes: true, reviewedAt: true, scheduledFor: true, completedAt: true, createdAt: true, updatedAt: true, organization: { select: { name: true } }, history: { select: { fromStatus: true, toStatus: true, note: true, actorType: true, createdAt: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 200,
    });
    return NextResponse.json({ data: rows, total }, { headers: { "cache-control": "no-store" } });
  } catch (cause) { return fail(cause, "Unable to load fleet requests."); }
}

export async function PATCH(request: Request) {
  try {
    const admin = await requireAdminPermission("operations:write");
    const parsed = z.object({ id: z.string().uuid(), status: statusSchema, note: z.string().trim().max(500).optional(), scheduledFor: z.string().datetime({ offset: true }).optional() }).safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: { message: "Provide a valid request, status, and schedule." } }, { status: 422 });
    const input = parsed.data;
    if (input.status === "SCHEDULED" && !input.scheduledFor) return NextResponse.json({ error: { message: "Choose a scheduled date before scheduling." } }, { status: 422 });
    if (input.status === "REJECTED" && !input.note) return NextResponse.json({ error: { message: "Add a reason before rejecting this request." } }, { status: 422 });
    if (input.status === "SCHEDULED" && new Date(input.scheduledFor!).getTime() <= Date.now()) return NextResponse.json({ error: { message: "Choose a schedule time in the future." } }, { status: 422 });
    const result = await webPrisma.$transaction(async tx => {
      const current = await tx.fleetRequest.findUnique({ where: { id: input.id }, select: { id: true, organizationId: true, status: true } });
      if (!current) return { missing: true as const };
      if (!canTransitionFleetRequest(current.status, input.status)) return { invalidTransition: true as const, status: current.status };
      const now = new Date();
      const updated = await tx.fleetRequest.update({ where: { id: current.id }, data: { status: input.status, reviewNotes: input.note || undefined, reviewedAt: ["UNDER_REVIEW", "APPROVED", "REJECTED"].includes(input.status) ? now : undefined, reviewedById: admin.userId, scheduledFor: input.status === "SCHEDULED" ? new Date(input.scheduledFor!) : undefined, completedAt: input.status === "COMPLETED" ? now : undefined } });
      await tx.fleetRequestHistory.create({ data: { requestId: current.id, fromStatus: current.status, toStatus: input.status, note: input.note || null, actorType: "ADMIN", actorUserId: admin.userId } });
      await tx.auditLog.create({ data: { actorId: admin.userId, actorRole: admin.role, action: "FLEET_REQUEST_STATUS_CHANGED", entityType: "FleetRequest", entityId: current.id, before: { status: current.status }, after: { status: input.status, hasNote: Boolean(input.note), ...(input.status === "SCHEDULED" ? { scheduledFor: input.scheduledFor } : {}) } } });
      return { updated };
    }, { isolationLevel: "Serializable" });
    if ("missing" in result) return NextResponse.json({ error: { message: "Fleet request not found." } }, { status: 404 });
    if ("invalidTransition" in result) return NextResponse.json({ error: { message: `Cannot change a ${result.status} request to ${input.status}.` } }, { status: 409 });
    return NextResponse.json({ data: { id: result.updated.id, status: result.updated.status } }, { headers: { "cache-control": "no-store" } });
  } catch (cause) { return fail(cause, "Unable to update fleet request."); }
}
