import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

export async function GET(request: Request) {
  try {
    await requireAdminPermission("operations:write");
    const parsed = z.enum(["SUBMITTED", "UNDER_REVIEW", "APPROVED", "REJECTED", "SCHEDULED", "COMPLETED"]).optional().safeParse(new URL(request.url).searchParams.get("status") || undefined);
    if (!parsed.success) return NextResponse.json({ error: { message: "Invalid request status filter." } }, { status: 422 });
    const data = await webPrisma.fleetRequest.findMany({ where: parsed.data ? { status: parsed.data } : {}, select: { id: true, kind: true, subject: true, description: true, status: true, createdAt: true, organization: { select: { name: true } }, history: { select: { fromStatus: true, toStatus: true, actorRole: true, createdAt: true }, orderBy: { createdAt: "asc" } } }, orderBy: { createdAt: "desc" }, take: 100 });
    return NextResponse.json({ data }, { headers: { "cache-control": "no-store" } });
  } catch (error) { return NextResponse.json({ error: { message: "Fleet requests unavailable." } }, { status: error instanceof AdminAuthError ? error.status : 503 }); }
}
