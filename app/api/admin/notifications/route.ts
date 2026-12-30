import { NextResponse } from "next/server";
import { z } from "zod";
import { listNotifications, markRead } from "@/apps/api/src/domain/notifications";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";

const where = { audience: "STAFF" };
const body = z.object({ ids: z.array(z.string().uuid()).min(1).max(100).optional() }).strict();
const fail = (error: unknown) => {
  const status = error instanceof AdminAuthError ? error.status : 503;
  return NextResponse.json({ error: { message: status === 503 ? "Alerts are unavailable. Please retry." : "Admin access required." } }, { status });
};

export async function GET(request: Request) {
  try {
    const admin = await requireAdminPermission("campaign:read");
    const query = new URL(request.url).searchParams;
    const data = await listNotifications(webPrisma, admin.userId, where, { skip: Math.max(0, Math.floor(Number(query.get("skip")) || 0)), unreadOnly: query.get("unread") === "true" });
    return NextResponse.json({ data }, { headers: { "cache-control": "no-store" } });
  } catch (error) { return fail(error); }
}

export async function POST(request: Request) {
  try {
    const admin = await requireAdminPermission("campaign:read");
    const parsed = body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: { message: "Invalid request." } }, { status: 422 });
    return NextResponse.json({ data: { read: await markRead(webPrisma, admin.userId, where, parsed.data.ids) } });
  } catch (error) { return fail(error); }
}
