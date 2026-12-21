import { NextResponse } from "next/server";
import { webContext } from "@/lib/web-owner";
import { webPrisma } from "@/lib/web-prisma";
import { adBalance } from "@/lib/ad-balance";
export async function GET() {
  const context = await webContext();
  if (!context) return NextResponse.json({ error: { code: "AUTH_REQUIRED", message: "Sign in required" } }, { status: 401 });
  const approved = context.account.accountType === "BRAND" && context.organization?.type === "BRAND"
    && context.organization.verificationStatus === "VERIFIED"
    && await webPrisma.smbApplication.findFirst({ where: { accountId: context.account.id, organizationId: context.organization.id, status: "APPROVED" } });
  if (!approved) return NextResponse.json({ error: { code: "SMB_REQUIRED", message: "Approved local business required" } }, { status: 403 });
  const result = await adBalance(context.account.id);
  return NextResponse.json({ data: { availableBalancePaise: result.availablePaise.toString(), currency: result.account.currency, entries: result.entries.map(entry => ({ ...entry, amountPaise: entry.amountPaise.toString() })), recharges: result.recharges.map(order => ({ ...order, amountPaise: order.amountPaise.toString() })) } });
}
