import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminAuthError, getAuthenticatedAdmin } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";
import { withoutCampaignDeliveryDates } from "@/lib/campaign-delivery-presentation";
import { campaignDateWindow, DEFAULT_CAMPAIGN_TIMEZONE } from "@/apps/api/src/domain/campaign-date-window";
import { findCampaignClients } from "@/apps/api/src/domain/campaign-client";
import { THREE_ZONE_AD_SPONSOR_QR_V1 } from "@/apps/api/src/domain/presentation-layout";

export const dynamic = "force-dynamic";
const offerSchema = z.object({ brandName: z.string().trim().max(120).optional(), offerTitle: z.string().trim().max(160).optional(), offerSubtitle: z.string().trim().max(240).optional(), offerValue: z.string().trim().max(120).optional(), ctaType: z.string().trim().max(40).optional(), ctaLabel: z.string().trim().max(80).optional(), ctaUrl: z.string().trim().max(2048).optional() }).strict();
const createSchema = z.object({ name: z.string().trim().min(1).max(160), advertiser: z.string().trim().max(160).optional(), campaignType: z.enum(["INTERNAL_TEST", "CLIENT"]).default("INTERNAL_TEST"), clientEmail: z.string().trim().email().optional(), clientOrganizationId: z.string().uuid().optional(), deliverySlot: z.enum(["MAIN", "SPONSORED"]).default("MAIN"), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), timezone: z.literal(DEFAULT_CAMPAIGN_TIMEZONE).default(DEFAULT_CAMPAIGN_TIMEZONE), layout: z.enum(["FULLSCREEN_AD", "FOUR_ZONE", "FOUR_ZONE_V3", "SPLIT_50_25_25", THREE_ZONE_AD_SPONSOR_QR_V1]).optional(), offer: offerSchema.optional() }).strict();
const safe = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, item) => typeof item === "bigint" ? Number(item) : item));
function errorResponse(error: unknown, requestId = randomUUID()) {
  const authError = error instanceof AdminAuthError;
  const prismaCode = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
  const databaseDown = error instanceof Prisma.PrismaClientInitializationError || prismaCode === "P1001" || prismaCode === "P1002";
  const schemaDrift = prismaCode === "P2021" || prismaCode === "P2022";
  const status = authError ? error.status : databaseDown || schemaDrift ? 503 : 500;
  const code = authError ? error.code : databaseDown ? "DATABASE_UNAVAILABLE" : schemaDrift ? "DATABASE_SCHEMA_MISMATCH" : "CAMPAIGN_SERVICE_ERROR";
  const message = authError
    ? status === 502 ? "Admin authentication service is unavailable. Retry when the backend is healthy." : "Admin access required"
    : databaseDown ? "Campaign database is unavailable. Contact the operator with this request ID."
    : schemaDrift ? "Campaign database schema needs operator attention. Contact support with this request ID."
    : "Campaign service failed. Contact support with this request ID.";
  // Do not print Prisma messages, SQL or connection strings into shared logs.
  console.error("[admin/campaigns] failed", {
    requestId,
    errorType: error instanceof Error ? error.name : "unknown",
    ...(prismaCode ? { prismaCode } : {}),
  });
  return NextResponse.json({ error: { code, message }, requestId }, {
    status, headers: { "x-request-id": requestId, "cache-control": "no-store" },
  });
}
// Without parameters this returns every open campaign, which the Creative Library relies on.
const listSchema = z.object({ search: z.string().trim().max(120).optional(), status: z.string().regex(/^[A-Z_]{1,40}$/).optional(), skip: z.coerce.number().int().min(0).default(0), take: z.coerce.number().int().min(1).max(100).optional() });

export async function GET(request: Request) {
  try { const admin = await getAuthenticatedAdmin(); if (!canAdmin(admin.role, "campaign:read")) throw new AdminAuthError("ADMIN_ACCESS_DENIED", 403); const query = listSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams)); if (!query.success) return NextResponse.json({ error: { message: "Invalid campaign filter." } }, { status: 422 }); const { search, status, skip, take } = query.data; const open: Prisma.CampaignWhereInput = { status: { not: "ARCHIVED" }, ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" } }, { ownerEmail: { contains: search, mode: "insensitive" } }] } : {}) }; const where: Prisma.CampaignWhereInput = status ? { AND: [open, { status }] } : open; const [total, byStatus] = await Promise.all([webPrisma.campaign.count({ where }), webPrisma.campaign.groupBy({ by: ["status"], where: open, _count: { _all: true } })]); const campaigns = await webPrisma.campaign.findMany({ where, skip, take, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], include: { creatives: { where: { status: { not: "ARCHIVED" } }, include: { asset: true }, orderBy: [{ status: "asc" }, { displayOrder: "asc" }] }, assignments: { where: { active: true }, select: { displayId: true } } } }); return NextResponse.json({ total, statusCounts: Object.fromEntries(byStatus.map(item => [item.status, item._count._all])), data: safe(campaigns.map(raw => { const campaign = withoutCampaignDeliveryDates(raw); return { ...campaign, startDate: raw.startsAt ? new Intl.DateTimeFormat("en-CA", { timeZone: DEFAULT_CAMPAIGN_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(raw.startsAt) : null, endDate: raw.endsAt ? new Intl.DateTimeFormat("en-CA", { timeZone: DEFAULT_CAMPAIGN_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(raw.endsAt.getTime() - 1)) : null, timezone: DEFAULT_CAMPAIGN_TIMEZONE, selectedScreens: campaign.assignments.length, creativeCount: campaign.creatives.length, approvedCreativeCount: campaign.creatives.filter(item => item.status === "APPROVED").length, pendingCreativeCount: campaign.creatives.filter(item => item.status === "PENDING_REVIEW").length, creative: campaign.creatives.find(item => item.status === "APPROVED") ?? campaign.creatives[0] ?? null }; })) }); } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  try { const admin = await getAuthenticatedAdmin(); if (!canAdmin(admin.role, "campaign:create")) throw new AdminAuthError("ADMIN_ACCESS_DENIED", 403); const parsed = createSchema.safeParse(await request.json().catch(() => null)); if (!parsed.success) return NextResponse.json({ error: { message: "Provide a campaign name, start date, end date, and valid delivery authorization." } }, { status: 422 }); const input = parsed.data; const client = input.campaignType === "CLIENT" ? (input.clientEmail && input.clientOrganizationId ? (await findCampaignClients(webPrisma, { email: input.clientEmail, organizationId: input.clientOrganizationId })).clients[0] : undefined) : undefined; if (input.campaignType === "CLIENT" && !client) return NextResponse.json({ error: { code: "CLIENT_NOT_VERIFIED", message: "Choose a verified brand or business account." } }, { status: 422 }); let dateWindow; try { dateWindow = campaignDateWindow(input.startDate, input.endDate, input.timezone); } catch (error) { return NextResponse.json({ error: { code: error instanceof Error ? error.message : "CAMPAIGN_DATE_INVALID", message: "Choose valid inclusive campaign dates and a valid timezone." } }, { status: 422 }); } const metadata = { campaignType: input.campaignType, target: { mode: "MANUAL_SCREENS" }, advertiser: client?.organization ?? input.advertiser ?? "", ...(client ? { clientOrganizationId: client.organizationId } : {}), offer: input.offer ?? {}, ...(input.layout ? { presentationLayout: input.layout } : {}) }; const campaign = await webPrisma.$transaction(async tx => { const created = await tx.campaign.create({ data: { name: input.name, status: "DRAFT", deliverySlot: input.deliverySlot, startsAt: dateWindow.startsAt, endsAt: dateWindow.endsAt, timezone: input.timezone, ...(input.layout ? { layout: input.layout } : {}), offlinePlaysPerDisplay: null, unlimitedOfflineDelivery: true, commercialFundingStatus: client ? "UNFUNDED" : "INTERNAL_TEST", userId: client?.userId, ownerEmail: client?.email, metadata } }); await tx.auditLog.create({ data: { actorId: admin.userId, actorRole: admin.role, action: "CAMPAIGN_CREATED", entityType: "Campaign", entityId: created.id, after: { name: created.name, status: created.status, campaignType: input.campaignType, clientUserId: client?.userId ?? null, clientOrganizationId: client?.organizationId ?? null, deliverySlot: input.deliverySlot, layout: input.layout ?? "SCREEN_ASSIGNED", startDate: input.startDate, endDate: input.endDate, timezone: input.timezone } } }); return created; }); return NextResponse.json({ data: safe({ ...withoutCampaignDeliveryDates(campaign), startDate: input.startDate, endDate: input.endDate, timezone: input.timezone }) }, { status: 201 }); } catch (error) { return errorResponse(error); }
}
