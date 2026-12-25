import { NextResponse } from "next/server";
import { AdminAuthError, getAuthenticatedAdmin, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";
import { z } from "zod";
const schema = z.object({ layoutType: z.enum(["V3_SPONSORED", "FOUR_ZONE", "AD_NAV_OFFER", "SPLIT_50_25_25", "FULLSCREEN_AD", "FULLSCREEN_SERVICE", "SPECIAL_CAMPAIGN"]).optional(), primaryWidthPercent: z.number().int().min(55).max(80), adHeightPercent: z.number().int().min(70).max(95), qrHeightPercent: z.number().int().min(25).max(70), newsScrollSpeed: z.number().int().min(10).max(120), layoutContractVersion: z.number().int().min(1).max(3).default(2) });
const fail = (e: unknown, message: string) => NextResponse.json({ error: { message: e instanceof AdminAuthError ? "Admin access required" : message } }, { status: e instanceof AdminAuthError ? e.status : 503 });
export async function GET(_request: Request, { params }: { params: Promise<{ screenId: string }> }) {
  try {
    await getAuthenticatedAdmin();
    const { screenId } = await params;
    const display = await webPrisma.display.findUnique({ where: { id: screenId }, select: {
      appVersion: true, lastHeartbeatAt: true, supportsSponsoredSlot: true, manifestVersion: true, currentPlaybackState: true, zoneConfig: true,
      layoutAssignments: { where: { revokedAt: null }, orderBy: { assignedAt: "desc" }, take: 1, select: { state: true, template: { select: { name: true, mode: true } }, revision: { select: { revision: true } } } },
      proofs: { where: { status: "VALID", playbackCompleted: true }, orderBy: { playbackStartedAt: "desc" }, take: 1, select: { playbackStartedAt: true } },
    } });
    if (!display) return NextResponse.json({ error: { message: "Screen not found." } }, { status: 404 });
    const defaults = { displayId: screenId, layoutContractVersion: 2, primaryWidthPercent: 67, adHeightPercent: 86, qrHeightPercent: 47, newsScrollSpeed: 42 };
    const assignment = display.layoutAssignments[0];
    return NextResponse.json({ data: {
      ...(display.zoneConfig ?? defaults),
      playerSupportsSponsoredSlot: display.supportsSponsoredSlot,
      capability: {
        appVersion: display.appVersion, lastHeartbeatAt: display.lastHeartbeatAt, supportsSponsoredSlot: display.supportsSponsoredSlot,
        savedContractVersion: display.zoneConfig?.layoutContractVersion ?? null,
        studio: assignment ? { name: assignment.template.name, mode: assignment.template.mode, state: assignment.state, revision: assignment.revision.revision } : null,
      },
      playback: { state: display.currentPlaybackState, manifestVersion: display.manifestVersion, lastProofAt: display.proofs[0]?.playbackStartedAt ?? null },
    } });
  } catch (e) { return fail(e, "Zone configuration unavailable"); }
}
export async function PUT(request: Request, { params }: { params: Promise<{ screenId: string }> }) { try { const admin = await requireAdminPermission("device:write"); const { screenId } = await params; const parsed = schema.safeParse(await request.json().catch(() => null)); if (!parsed.success) return NextResponse.json({ error: { message: "Invalid zone configuration." } }, { status: 422 }); const data = { ...parsed.data, layoutContractVersion: parsed.data.layoutType ? parsed.data.layoutType === "V3_SPONSORED" ? 3 : 1 : parsed.data.layoutContractVersion }; const display = await webPrisma.display.findUnique({ where: { id: screenId }, select: { id: true, supportsSponsoredSlot: true } }); if (!display) return NextResponse.json({ error: { message: "Screen not found." } }, { status: 404 }); if (data.layoutContractVersion === 3 && !display.supportsSponsoredSlot) return NextResponse.json({ error: { message: "V3 requires a paired screen heartbeat that confirms sponsored-slot support." } }, { status: 409 }); const row = await webPrisma.displayZoneConfig.upsert({ where: { displayId: screenId }, update: data, create: { displayId: screenId, ...data } }); await webPrisma.auditLog.create({ data: { actorId: admin.userId, actorRole: admin.role, action: "DISPLAY_ZONE_CONFIG_UPDATED", entityType: "DisplayZoneConfig", entityId: row.id, after: data } }); return NextResponse.json({ data: { ...row, playerSupportsSponsoredSlot: display.supportsSponsoredSlot } }); } catch (e) { return fail(e, "Zone configuration unavailable"); } }
