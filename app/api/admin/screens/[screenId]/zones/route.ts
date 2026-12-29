import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";
const fail = (e: unknown, message: string) => NextResponse.json({ error: { message: e instanceof AdminAuthError ? "Admin access required" : message } }, { status: e instanceof AdminAuthError ? e.status : 503 });
export async function GET(_request: Request, { params }: { params: Promise<{ screenId: string }> }) {
  try {
    await requireAdminPermission("device:read");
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
// Saved by the API, which asks for a fresh authenticator code first.
export async function PUT(request: Request, { params }: { params: Promise<{ screenId: string }> }) {
  try {
    await requireAdminPermission("device:write");
    const { screenId } = await params;
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(screenId)) return NextResponse.json({ error: { message: "Screen not found." } }, { status: 404 });
    const response = await proxyAdminRequest(`/api/admin/displays/${screenId}/zones`, { method: "PUT", headers: { "content-type": "application/json" }, body: await request.text() });
    return NextResponse.json(await response.json(), { status: response.status });
  } catch (e) { return fail(e, "Zone configuration unavailable"); }
}
