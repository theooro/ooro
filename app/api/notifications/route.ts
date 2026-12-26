import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { listNotifications, markRead } from "@/apps/api/src/domain/notifications";
import { advertiserCampaignScope } from "@/lib/advertiser-campaign-scope";
import { webContext } from "@/lib/web-owner";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";

const body = z.object({ ids: z.array(z.string().uuid()).min(1).max(100).optional() }).strict();

/** A client sees alerts for campaigns they can already open, and for their own account and organisation. */
async function reader() {
  const context = await webContext();
  if (!context) return null;
  const where: Prisma.NotificationWhereInput = { audience: "CLIENT", OR: [
    { campaign: await advertiserCampaignScope(context) },
    { accountId: context.account.id },
    ...(context.organization && context.organization.verificationStatus === "VERIFIED" ? [{ organizationId: context.organization.id }] : []),
  ] };
  return { id: context.account.id, where };
}
const signedOut = () => NextResponse.json({ error: { message: "Sign in to view notifications." } }, { status: 401 });
const unavailable = () => NextResponse.json({ error: { message: "Notifications are unavailable. Please retry." } }, { status: 503 });

export async function GET(request: Request) {
  try {
    const client = await reader();
    if (!client) return signedOut();
    const query = new URL(request.url).searchParams;
    const data = await listNotifications(webPrisma, client.id, client.where, { skip: Math.max(0, Math.floor(Number(query.get("skip")) || 0)), unreadOnly: query.get("unread") === "true" });
    return NextResponse.json({ data }, { headers: { "cache-control": "no-store" } });
  } catch { return unavailable(); }
}

export async function POST(request: Request) {
  try {
    const client = await reader();
    if (!client) return signedOut();
    const parsed = body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: { message: "Invalid request." } }, { status: 422 });
    return NextResponse.json({ data: { read: await markRead(webPrisma, client.id, client.where, parsed.data.ids) } });
  } catch { return unavailable(); }
}
