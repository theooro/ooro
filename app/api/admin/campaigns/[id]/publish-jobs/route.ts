import { NextResponse } from "next/server";
import { z } from "zod";
import { cancelPublishJob, enqueuePublish, PublishJobError } from "@/apps/api/src/domain/campaign-publish-job";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";

const schema = z.object({ search: z.string().trim().max(120).optional(), screenType: z.string().trim().max(40).optional() }).strict();
type Context = { params: Promise<{ id: string }> };

function fail(error: unknown) {
  if (error instanceof PublishJobError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 409 });
  const status = error instanceof AdminAuthError ? error.status : 503;
  return NextResponse.json({ error: { message: status === 503 ? "Publishing is unavailable. Please retry." : "Campaign scheduling permission is required." } }, { status });
}

/** The newest job for this campaign, with why screens were refused. */
export async function GET(_request: Request, { params }: Context) {
  try {
    await requireAdminPermission("campaign:schedule");
    const { id } = await params;
    const job = await webPrisma.campaignPublishJob.findFirst({ where: { campaignId: id }, orderBy: { createdAt: "desc" } });
    const refused = job?.rejected ? await webPrisma.campaignPublishTarget.groupBy({ by: ["reason"], where: { jobId: job.id, state: "REJECTED" }, _count: { _all: true } }) : [];
    return NextResponse.json({ data: job ? { ...job, refused: refused.map(item => ({ reason: item.reason, screens: item._count._all })) } : null }, { headers: { "cache-control": "no-store" } });
  } catch (error) { return fail(error); }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const admin = await requireAdminPermission("campaign:schedule");
    const { id } = await params;
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!z.string().uuid().safeParse(id).success || !parsed.success) return NextResponse.json({ error: { message: "Choose which screens to add." } }, { status: 422 });
    const job = await enqueuePublish(webPrisma, { campaignId: id, ...parsed.data, actorId: admin.userId });
    await webPrisma.auditLog.create({ data: { actorId: admin.userId, actorRole: admin.role, action: "CAMPAIGN_BULK_PUBLISH_REQUESTED", entityType: "Campaign", entityId: id, after: { jobId: job.id, screens: job.total, ...parsed.data } } });
    return NextResponse.json({ data: job }, { status: 202 });
  } catch (error) { return fail(error); }
}

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const admin = await requireAdminPermission("campaign:schedule");
    const { id } = await params;
    const job = await webPrisma.campaignPublishJob.findFirst({ where: { campaignId: id, status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true } });
    if (!job || !await cancelPublishJob(webPrisma, job.id)) return NextResponse.json({ error: { message: "Nothing is being published." } }, { status: 409 });
    await webPrisma.auditLog.create({ data: { actorId: admin.userId, actorRole: admin.role, action: "CAMPAIGN_BULK_PUBLISH_CANCELLED", entityType: "Campaign", entityId: id, after: { jobId: job.id } } });
    return NextResponse.json({ data: { cancelled: true } });
  } catch (error) { return fail(error); }
}
