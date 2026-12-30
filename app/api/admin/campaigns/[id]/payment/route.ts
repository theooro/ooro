import { NextResponse } from "next/server";
import { z } from "zod";
import { campaignAccount } from "@/apps/api/src/domain/campaign-payment";
import { AdminAuthError, proxyAdminRequest, requireAdminPermission } from "@/lib/auth/backend-session";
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

// Recorded by the API, which asks for a fresh authenticator code first.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!z.string().uuid().safeParse(id).success || !parsed.success) return NextResponse.json({ error: { message: "Enter the payment reference and the amount in rupees, for example 1500 or 1500.50." } }, { status: 422 });
    const response = await proxyAdminRequest(`/api/admin/finance/campaigns/${id}/payment`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed.data) });
    return NextResponse.json(await response.json(), { status: response.status });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 500;
    return NextResponse.json({ error: { message: status === 500 ? "Payment could not be recorded" : "Admin access required" } }, { status });
  }
}
