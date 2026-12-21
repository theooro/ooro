import { webPrisma } from "@/lib/web-prisma";
// Outstanding one-play authorizations are unavailable until settled or expired.
export async function adBalance(accountId: string) {
  const account = await webPrisma.adBalanceAccount.upsert({ where: { accountId }, update: {}, create: { accountId } });
  const entries = await webPrisma.adBalanceLedgerEntry.findMany({ where: { accountId: account.id }, orderBy: { createdAt: "desc" }, take: 50 });
  const recharges = await webPrisma.adBalanceRechargeOrder.findMany({ where: { accountId }, orderBy: { createdAt: "desc" }, take: 20 });
  const holds = await webPrisma.radiusPermit.aggregate({ where: { accountId, eventId: null, expiresAt: { gt: new Date() } }, _sum: { pricePaise: true } });
  const availablePaise = account.cachedBalancePaise - BigInt(holds._sum.pricePaise ?? 0);
  return { account, entries, recharges, availablePaise };
}
