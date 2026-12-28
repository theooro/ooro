import { NextResponse } from "next/server";
import { z } from "zod";
import { refusedScreensCsv } from "@/apps/api/src/domain/campaign-publish-job";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";

/** The screens the newest bulk publish refused, one row each. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdminPermission("campaign:schedule");
    const { id } = await params;
    const job = z.string().uuid().safeParse(id).success ? await webPrisma.campaignPublishJob.findFirst({ where: { campaignId: id }, orderBy: { createdAt: "desc" }, select: { id: true } }) : null;
    if (!job) return NextResponse.json({ error: { message: "Nothing has been published for this campaign." } }, { status: 404 });
    const rows = refusedScreensCsv(webPrisma, job.id);
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await rows.next();
        if (next.done) controller.close();
        else controller.enqueue(encoder.encode(next.value));
      },
    });
    return new Response(body, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="refused-screens-${id}.csv"`, "cache-control": "no-store" } });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 503;
    return NextResponse.json({ error: { message: status === 503 ? "The list is unavailable. Please retry." : "Campaign scheduling permission is required." } }, { status });
  }
}
