import { NextResponse } from "next/server";
import { z } from "zod";
import { CampaignPaymentError, recordOfflinePayment } from "@/apps/api/src/domain/campaign-payment";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

const schema = z.object({ reference: z.string().trim().min(1).max(120), amountRupees: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/), note: z.string().trim().max(500).optional() }).strict();

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdminPermission("campaign:read");
    const { id } = await params;
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!z.string().uuid().safeParse(id).success || !parsed.success) return NextResponse.json({ error: { message: "Enter the payment reference and the amount in rupees, for example 1500 or 1500.50." } }, { status: 422 });
    const [rupees, paise = ""] = parsed.data.amountRupees.split(".");
    const amountPaise = Number(rupees) * 100 + Number(paise.padEnd(2, "0"));
    const result = await webPrisma.$transaction(tx => recordOfflinePayment(tx, { campaignId: id, reference: parsed.data.reference, amountPaise, note: parsed.data.note, actorId: admin.userId, actorRole: admin.role }));
    return NextResponse.json({ data: { fundingStatus: "PAID", ...result } });
  } catch (error) {
    if (error instanceof CampaignPaymentError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: error.code === "FORBIDDEN" ? 403 : error.code === "NOT_FOUND" ? 404 : error.code === "INVALID_PAYMENT" ? 422 : 409 });
    const status = error instanceof AdminAuthError ? error.status : 500;
    return NextResponse.json({ error: { message: status === 500 ? "Payment could not be recorded" : "Admin access required" } }, { status });
  }
}
