import { NextResponse } from "next/server";
import { z } from "zod";
import { setAccountManager } from "@/apps/api/src/domain/client-workspace";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";

const body = z.object({ accountManagerId: z.string().uuid().nullable() }).strict();

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdminPermission("admin:write");
    const { id } = await params;
    const parsed = body.safeParse(await request.json().catch(() => null));
    if (!z.string().uuid().safeParse(id).success || !parsed.success) return NextResponse.json({ error: { message: "Choose an account manager." } }, { status: 422 });
    const result = await setAccountManager(webPrisma, id, parsed.data.accountManagerId, admin);
    if (result !== "OK") return NextResponse.json({ error: { message: result === "NOT_FOUND" ? "Client not found." : "Choose an active staff member." } }, { status: result === "NOT_FOUND" ? 404 : 422 });
    return NextResponse.json({ data: { saved: true } });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 503;
    return NextResponse.json({ error: { message: status === 503 ? "Could not save. Please retry." : "You do not have permission for this." } }, { status });
  }
}
