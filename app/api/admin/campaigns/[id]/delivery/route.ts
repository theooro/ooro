import { NextResponse } from "next/server";
import { z } from "zod";
import { campaignDelivery, DELIVERY_STATES, retryDelivery } from "@/apps/api/src/domain/campaign-delivery";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";

const state = z.enum([...DELIVERY_STATES, "PROBLEMS"]);
const retry = z.object({ displayIds: z.array(z.string().uuid()).min(1).max(200).optional(), state: state.optional() }).strict();
type Context = { params: Promise<{ id: string }> };

function fail(error: unknown) {
  const status = error instanceof AdminAuthError ? error.status : 503;
  return NextResponse.json({ error: { message: status === 503 ? "Delivery status is unavailable. Please retry." : "You do not have permission for this." } }, { status });
}
const missing = () => NextResponse.json({ error: { message: "Campaign not found." } }, { status: 404 });
const findCampaign = async (id: string) => z.string().uuid().safeParse(id).success ? webPrisma.campaign.findUnique({ where: { id }, select: { id: true, name: true, status: true } }) : null;

export async function GET(request: Request, { params }: Context) {
  try {
    await requireAdminPermission("device:read");
    const campaign = await findCampaign((await params).id);
    if (!campaign) return missing();
    const query = new URL(request.url).searchParams;
    const chosen = state.safeParse(query.get("state"));
    const skip = Math.max(0, Math.floor(Number(query.get("skip")) || 0));
    const delivery = await campaignDelivery(webPrisma, campaign.id, { state: chosen.success ? chosen.data : undefined, skip });
    return NextResponse.json({ data: { campaign, ...delivery } }, { headers: { "cache-control": "no-store" } });
  } catch (error) { return fail(error); }
}

/** Ask the chosen screens, or every screen with a problem, to synchronise again. */
export async function POST(request: Request, { params }: Context) {
  try {
    const admin = await requireAdminPermission("campaign:schedule");
    const campaign = await findCampaign((await params).id);
    if (!campaign) return missing();
    const parsed = retry.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: { message: "Choose which screens to retry." } }, { status: 422 });
    const queued = await retryDelivery(webPrisma, campaign.id, parsed.data);
    await webPrisma.auditLog.create({ data: { actorId: admin.userId, actorRole: admin.role, action: "CAMPAIGN_DELIVERY_RETRIED", entityType: "Campaign", entityId: campaign.id, after: { queued, ...parsed.data } } });
    return NextResponse.json({ data: { queued } });
  } catch (error) { return fail(error); }
}
