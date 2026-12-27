import { NextResponse } from "next/server";
import { z } from "zod";
import { CampaignPaymentError, campaignAccount, recordOfflinePayment, recordRefund, setAgreedAmount } from "@/apps/api/src/domain/campaign-payment";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

const schema = z.object({ reference: z.string().trim().min(1).max(120), amountRupees: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/), note: z.string().trim().max(500).optional(), action: z.enum(["PAYMENT", "REFUND", "AGREE"]).optional(), override: z.boolean().optional() }).strict();

const json = (value: unknown) => JSON.parse(JSON.stringify(value, (_, item) => typeof item === "bigint" ? item.toString() : item));

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdminPermission("finance:read");
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: { message: "Campaign not found" } }, { status: 404 });
    const account = await campaignAccount(webPrisma, id);
    const entries = await webPrisma.campaignLedgerEntry.findMany({ where: { campaignId: id }, orderBy: { createdAt: "asc" } });
    return NextResponse.json({ data: json({ ...account, entries }) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 503;
    return NextResponse.json({ error: { message: status === 503 ? "Payments are unavailable" : "Finance access required" } }, { status });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdminPermission("finance:read");
    const { id } = await params;
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!z.string().uuid().safeParse(id).success || !parsed.success) return NextResponse.json({ error: { message: "Enter the payment reference and the amount in rupees, for example 1500 or 1500.50." } }, { status: 422 });
    const [rupees, paise = ""] = parsed.data.amountRupees.split(".");
    const amountPaise = Number(rupees) * 100 + Number(paise.padEnd(2, "0"));
    const entry = { campaignId: id, reference: parsed.data.reference, amountPaise, note: parsed.data.note, actorId: admin.userId, actorRole: admin.role };
    const result = await webPrisma.$transaction(async tx => {
      if (parsed.data.action === "AGREE") return setAgreedAmount(tx, entry);
      if (parsed.data.action === "REFUND") return recordRefund(tx, entry);
      return recordOfflinePayment(tx, { ...entry, override: parsed.data.override });
    });
    return NextResponse.json({ data: json({ ...await campaignAccount(webPrisma, id), ...result }) });
  } catch (error) {
    if (error instanceof CampaignPaymentError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: error.code === "FORBIDDEN" ? 403 : error.code === "NOT_FOUND" ? 404 : ["INVALID_PAYMENT", "OVERPAYMENT", "REFUND_TOO_LARGE"].includes(error.code) ? 422 : 409 });
    const status = error instanceof AdminAuthError ? error.status : 500;
    return NextResponse.json({ error: { message: status === 500 ? "Payment could not be recorded" : "Admin access required" } }, { status });
  }
}
