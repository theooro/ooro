import { playTotals } from "@/apps/api/src/domain/proof-totals";
import { byDisplay, latestCampaignCommandIds, latestCampaignProofIds } from "@/apps/api/src/domain/latest-per-display";
import { PAYMENT_ROLES } from "@/apps/api/src/domain/campaign-payment";
import { assertSponsoredPlacement } from "@/apps/api/src/domain/campaign-guards";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { AdminAuthError, getAuthenticatedAdmin, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";
import { withoutCampaignDeliveryDates } from "@/lib/campaign-delivery-presentation";
import { safeDestination } from "@/apps/api/src/domain/qr-destination";
import { getDisplayConnectivity } from "@/apps/api/src/domain/display-health";
import { campaignDateInTimezone, campaignDateWindow, DEFAULT_CAMPAIGN_TIMEZONE } from "@/apps/api/src/domain/campaign-date-window";
import { THREE_ZONE_AD_SPONSOR_QR_V1 } from "@/apps/api/src/domain/presentation-layout";
import { isDeepStrictEqual } from "node:util";
import { applyCampaignScreens, CampaignPublishError } from "@/apps/api/src/domain/campaign-publish";
import { canBecome } from "@/apps/api/src/domain/campaign-status";

export const dynamic = "force-dynamic";
const offerSchema = z.object({ brandName: z.string().trim().max(120).optional(), offerTitle: z.string().trim().max(160).optional(), offerSubtitle: z.string().trim().max(240).optional(), offerValue: z.string().trim().max(120).optional(), ctaType: z.string().trim().max(40).optional(), ctaLabel: z.string().trim().max(80).optional(), ctaUrl: z.string().trim().max(2048).optional() }).strict();
const updateSchema = z.object({ name: z.string().trim().min(1).max(160).optional(), status: z.enum(["DRAFT", "APPROVED", "REJECTED", "ACTIVE", "PAUSED", "STOPPED", "COMPLETED"]).optional(), deliverySlot: z.enum(["MAIN", "SPONSORED"]).optional(), layout: z.enum(["FULLSCREEN_AD", "FOUR_ZONE", "FOUR_ZONE_V3", "SPLIT_50_25_25", THREE_ZONE_AD_SPONSOR_QR_V1]).nullable().optional(), screenIds: z.array(z.string().uuid()).max(1000).optional(), addScreenIds: z.array(z.string().uuid()).max(1000).optional(), removeScreenIds: z.array(z.string().uuid()).max(1000).optional(), expected: z.object({ status: z.string().max(40).optional(), screenIds: z.array(z.string().uuid()).max(1000).optional() }).strict().optional(), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), timezone: z.literal(DEFAULT_CAMPAIGN_TIMEZONE).optional(), offer: offerSchema.optional() }).strict();
const safe = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, item) => typeof item === "bigint" ? Number(item) : item));
function errorResponse(error: unknown) { if (error instanceof CampaignPublishError) return NextResponse.json({ error: { code: error.code, message: error.message, rejected: error.rejected } }, { status: error.code === "CAMPAIGN_CHANGED" ? 409 : 422 }); const status = error instanceof AdminAuthError ? error.status : 500; return NextResponse.json({ error: { code: error instanceof AdminAuthError ? error.code : "CAMPAIGN_UPDATE_FAILED", message: status === 500 ? "Admin campaign service unavailable" : "Admin access required" } }, { status }); }
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await getAuthenticatedAdmin();
    if (!canAdmin(admin.role, "campaign:read")) throw new AdminAuthError("ADMIN_ACCESS_DENIED", 403);
    const { id } = await params;
    const campaign = await webPrisma.campaign.findUnique({
      where: { id },
      include: {
        creatives: { include: { asset: true }, orderBy: { displayOrder: "asc" } },
        assignments: {
          where: { active: true },
          include: {
            display: {
              select: {
                id: true, name: true, state: true, manifestVersion: true, lastHeartbeatAt: true,
                currentCampaignId: true, currentCreativeId: true, currentPlaybackState: true, currentPlaybackStartedAt: true,
              },
            },
          },
        },
      },
    });
    if (!campaign) return NextResponse.json({ error: { message: "Campaign not found" } }, { status: 404 });
    const screenIds = campaign.assignments.map(item => item.displayId);
    const [commandIds, proofIds] = await Promise.all([latestCampaignCommandIds(webPrisma, screenIds, id), latestCampaignProofIds(webPrisma, screenIds, id)]);
    const [commandRows, proofRows] = await Promise.all([
      webPrisma.displayCommand.findMany({ where: { id: { in: commandIds } }, select: { displayId: true, status: true, createdAt: true, deliveredAt: true, acknowledgedAt: true, error: true } }),
      webPrisma.proofOfPlay.findMany({ where: { id: { in: proofIds } }, select: { displayId: true, creativeId: true, playbackStartedAt: true, playbackEndedAt: true, actualDuration: true, playbackCompleted: true, status: true } }),
    ]);
    const latestCommands = byDisplay(commandRows), latestProofs = byDisplay(proofRows);
    const [completedPlays, qrScans] = await Promise.all([
      playTotals(webPrisma, { campaignId: id, completed: true, status: "VALID" }).then(total => total.plays),
      webPrisma.qrScan.count({ where: { campaignId: id } }),
    ]);
    const assignments = campaign.assignments.map(assignment => ({ ...assignment, display: { ...assignment.display, commands: latestCommands.get(assignment.displayId) ?? [], proofs: latestProofs.get(assignment.displayId) ?? [], connectivity: getDisplayConnectivity(assignment.display.lastHeartbeatAt ?? undefined) } }));
    const campaignPublic = withoutCampaignDeliveryDates(campaign);
    const timezone = DEFAULT_CAMPAIGN_TIMEZONE;
    return NextResponse.json({ data: safe({ canRecordPayment: PAYMENT_ROLES.includes(admin.role), ...campaignPublic, startDate: campaignDateInTimezone(campaign.startsAt, timezone), endDate: campaign.endsAt ? campaignDateInTimezone(new Date(campaign.endsAt.getTime() - 1), timezone) : null, timezone, assignments, analytics: { completedPlays, qrScans, scanRate: completedPlays === 0 ? null : (qrScans / completedPlays) * 100 } }) });
  } catch (error) { return errorResponse(error); }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdminPermission("campaign:update"); const { id } = await params; const parsed = updateSchema.safeParse(await request.json().catch(() => null)); if (!parsed.success) return NextResponse.json({ error: { message: "Invalid campaign update." } }, { status: 422 }); const input = parsed.data;
    if (input.status === "APPROVED" || input.status === "REJECTED") await requireAdminPermission("campaign:approve");
    if (["ACTIVE", "PAUSED", "STOPPED", "COMPLETED"].includes(input.status ?? "")) await requireAdminPermission("campaign:schedule");
    if (input.deliverySlot) await requireAdminPermission("campaign:schedule");
    const stopsOnly = ["PAUSED", "STOPPED"].includes(input.status ?? "") && Object.keys(input).every(key => key === "status");
    if (!stopsOnly) await requireAdminPermission("campaign:update", { freshMfa: true });
    const campaign = await webPrisma.campaign.findUnique({ where: { id }, include: { creatives: { where: { status: "APPROVED" }, select: { type: true, asset: { select: { active: true, url: true, checksum: true } } } } } }); if (!campaign) return NextResponse.json({ error: { message: "Campaign not found" } }, { status: 404 }); if (campaign.status === "ARCHIVED") return NextResponse.json({ error: { code: "CAMPAIGN_ARCHIVED", message: "Archived campaigns are read-only." } }, { status: 409 });
    const deliverySlot = input.deliverySlot ?? campaign.deliverySlot;
    const timezone = DEFAULT_CAMPAIGN_TIMEZONE;
    const startDate = input.startDate ?? campaignDateInTimezone(campaign.startsAt, timezone);
    const endDate = input.endDate ?? (campaign.endsAt ? campaignDateInTimezone(new Date(campaign.endsAt.getTime() - 1), timezone) : null);
    let dateWindow: ReturnType<typeof campaignDateWindow> | null = null;
    if (startDate && endDate) {
      try { dateWindow = campaignDateWindow(startDate, endDate, timezone); }
      catch (error) { return NextResponse.json({ error: { code: error instanceof Error ? error.message : "CAMPAIGN_DATE_INVALID", message: "Choose valid inclusive campaign dates and a valid timezone." } }, { status: 422 }); }
    } else if (input.startDate || input.endDate || input.status === "ACTIVE") {
      return NextResponse.json({ error: { code: "CAMPAIGN_DATE_RANGE_REQUIRED", message: "Set both a start date and an end date before activating a campaign." } }, { status: 422 });
    }
    if (deliverySlot === "SPONSORED" && (!campaign.creatives.length || campaign.creatives.some(creative => creative.type.toUpperCase() !== "IMAGE"))) return NextResponse.json({ error: { code: "SPONSOR_IMAGE_REQUIRED", message: "A sponsored slot requires an approved image creative; video is not supported in this fixed slot." } }, { status: 422 });
    const hasDeliverableCreative = campaign.creatives.some(creative => creative.asset?.active && Boolean(creative.asset.url) && /^[a-f0-9]{64}$/i.test(creative.asset.checksum ?? ""));
    if (input.status === "ACTIVE") { if (!canBecome(campaign.status, "ACTIVE")) return NextResponse.json({error:{code:"CAMPAIGN_APPROVAL_REQUIRED",message:"Only an approved campaign can enter delivery."}},{status:409}); if (!hasDeliverableCreative) return NextResponse.json({error:{code:"APPROVED_CREATIVE_REQUIRED",message:"An approved creative with an active, checksummed asset is required before delivery."}},{status:409}); if (!["INTERNAL_TEST", "PAID", "FUNDED"].includes(campaign.commercialFundingStatus)) return NextResponse.json({error:{code:"CAMPAIGN_PAYMENT_REQUIRED",message:"Campaign funding must be verified before delivery."}},{status:409}); }
    if (input.status === "PAUSED" && !canBecome(campaign.status, "PAUSED")) return NextResponse.json({ error: { code: "CAMPAIGN_NOT_DELIVERING", message: "Only an active campaign can be paused." } }, { status: 409 });
    const current = (campaign.metadata && typeof campaign.metadata === "object" ? campaign.metadata : {}) as Record<string, unknown>; const requestedScreenIds = input.screenIds ? [...new Set(input.screenIds)] : undefined;
    // Stopping delivery and nothing else: a publish running in the background must not be able to refuse it.
    const stopOnly = (input.status === "PAUSED" || input.status === "STOPPED") && Object.keys(input).every(key => key === "status");
    if (input.offer?.ctaUrl && !safeDestination(input.offer.ctaUrl, false)) return NextResponse.json({ error: { code: "UNSAFE_QR_DESTINATION", message: "QR destination must use HTTPS." } }, { status: 422 });
    const nextMetadata: Record<string, unknown> = { ...current, offer: input.offer ?? current.offer ?? {}, deliveryTarget: { mode: "MANUAL_SCREENS" } };
    if (input.layout !== undefined) {
      if (input.layout === null) delete nextMetadata.presentationLayout;
      else nextMetadata.presentationLayout = input.layout;
    }
    const metadata = nextMetadata as Prisma.InputJsonValue;
    const status = input.status ?? campaign.status;
    const contentChanged = status !== campaign.status || deliverySlot !== campaign.deliverySlot
      || (input.layout !== undefined && (input.layout ?? undefined) !== current.presentationLayout)
      || (input.offer !== undefined && !isDeepStrictEqual(input.offer, current.offer ?? {}))
      || (dateWindow !== null && (dateWindow.startsAt.getTime() !== campaign.startsAt?.getTime() || dateWindow.endsAt.getTime() !== campaign.endsAt?.getTime()));
    const { updated, publish } = await webPrisma.$transaction(async tx => {
      const publish = await applyCampaignScreens(tx, { campaignId: id, expectedUpdatedAt: stopOnly ? undefined : campaign.updatedAt, screenIds: requestedScreenIds, addScreenIds: input.addScreenIds, removeScreenIds: input.removeScreenIds, activating: status === "ACTIVE" && campaign.status !== "ACTIVE", live: status === "ACTIVE", contentChanged, status, expected: input.expected });
      const updated = await tx.campaign.update({ where: { id }, data: { name: input.name, deliverySlot, status: input.status, ...(input.layout === undefined ? {} : { layout: input.layout ?? "FOUR_ZONE" }), startsAt: dateWindow?.startsAt, endsAt: dateWindow?.endsAt, timezone: dateWindow ? timezone : undefined, campaignCenterLat: null, campaignCenterLng: null, radiusKm: null, offlinePlaysPerDisplay: null, unlimitedOfflineDelivery: true, metadata } });
      await tx.auditLog.create({ data: { actorId: admin.userId, actorRole: admin.role, action: input.layout !== undefined ? "CAMPAIGN_LAYOUT_UPDATED" : input.deliverySlot ? "CAMPAIGN_DELIVERY_SLOT_UPDATED" : input.status === "PAUSED" || input.status === "STOPPED" ? "CAMPAIGN_PAUSED" : input.status === "APPROVED" ? "CAMPAIGN_APPROVED" : input.status === "COMPLETED" ? "CAMPAIGN_ENDED" : requestedScreenIds || input.addScreenIds || input.removeScreenIds ? "SCREENS_ASSIGNED" : "CAMPAIGN_UPDATED", entityType: "Campaign", entityId: id, before: { name: campaign.name, status: campaign.status, deliverySlot: campaign.deliverySlot, layout: campaign.layout, startsAt: campaign.startsAt, endsAt: campaign.endsAt, timezone: campaign.timezone }, after: { name: input.name, status: input.status, deliverySlot, layout: input.layout ?? (current.presentationLayout as string | undefined) ?? "SCREEN_ASSIGNED", startDate, endDate, timezone, screenCount: publish.screens, screensAdded: publish.added, screensRemoved: publish.removed, deliveryPolicy: "UNMETERED_CACHED_PLAYBACK" } } });
      if (updated.status === "ACTIVE") await assertSponsoredPlacement(tx, id);
      return { updated, publish };
      // Status changes write one row per assigned screen, which can outlast the 5 s default on a large fleet.
    }, { timeout: 30_000 });
    return NextResponse.json({ data: safe({ ...withoutCampaignDeliveryDates(updated), startDate, endDate, timezone, screenCount: publish.screens, syncRequested: publish.notified, commandType: publish.notified ? "SYNC_MANIFEST" : null }) });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdminPermission("campaign:update");
    const { id } = await params;
    const campaign = await webPrisma.campaign.findUnique({ where: { id } });
    if (!campaign) return NextResponse.json({ error: { message: "Campaign not found." } }, { status: 404 });
    if (campaign.status === "ARCHIVED") return NextResponse.json({ data: { id, status: "ARCHIVED", alreadyArchived: true } });
    const result = await webPrisma.$transaction(async tx => {
      const assignments = await tx.displayCampaignAssignment.findMany({ where: { campaignId: id, active: true }, select: { displayId: true } });
      await tx.displayCampaignAssignment.updateMany({ where: { campaignId: id }, data: { active: false } });
      await tx.displayCommand.createMany({ data: assignments.map(({ displayId }) => ({ displayId, commandType: "SYNC_MANIFEST", payload: { campaignId: id, status: "ARCHIVED" }, expiresAt: null })) });
      const archived = await tx.campaign.update({ where: { id }, data: { status: "ARCHIVED" } });
      await tx.auditLog.create({ data: { actorId: admin.userId, actorRole: admin.role, action: "CAMPAIGN_ARCHIVED", entityType: "Campaign", entityId: id, before: { status: campaign.status }, after: { status: "ARCHIVED", activeScreens: assignments.length, historicalSchedulesPreserved: true } } });
      return archived;
    });
    return NextResponse.json({ data: { id: result.id, status: result.status, activeScreens: 0 } });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 503;
    const message = error instanceof AdminAuthError
      ? status === 401 ? "Your admin session expired. Sign in again and retry." : status === 403 ? "Your account does not have permission to manage campaigns." : "Admin authentication is temporarily unavailable. Retry shortly."
      : "Campaign could not be removed. Please retry.";
    return NextResponse.json({ error: { message } }, { status });
  }
}
