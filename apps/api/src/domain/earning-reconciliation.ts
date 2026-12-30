import type { Prisma } from '@prisma/client'

type Actor = { userId?: string; role: string }
type Recorded = { id: string; amountMinor: bigint; status: string }
const completedRideTypes = ['BASE_COMPENSATION', 'RIDE_EARNING', 'AD_INCENTIVE', 'OORO_FUNDED_INCENTIVE', 'AD_EARNING']

/** Append evidence for Finance. Never change or delete the original financial record. */
export async function flagRecordedEarning(tx: Prisma.TransactionClient, entry: Recorded, reason: string, actor: Actor = { role: 'SYSTEM' }) {
  const where = { action: 'EARNING_RECONCILIATION_REQUIRED', entityType: 'EarningEntry', entityId: entry.id, after: { path: ['reason'], equals: reason } }
  if (await tx.auditLog.findFirst({ where, select: { id: true } })) return false
  await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: where.action, entityType: where.entityType, entityId: entry.id,
    before: { amountMinor: entry.amountMinor.toString(), status: entry.status }, after: { reason, financialRecordUnchanged: true } } })
  return true
}

export async function flagCancelledRideEarnings(tx: Prisma.TransactionClient, rideId: string) {
  const entries = await tx.earningEntry.findMany({ where: { rideId, dutySessionId: null, type: { in: completedRideTypes } }, select: { id: true, amountMinor: true, status: true } })
  for (const entry of entries) await flagRecordedEarning(tx, entry, 'CANCELLED_RIDE_RECONCILIATION_REQUIRED')
}

/** Bounded, explicit Finance inventory. Driver lock deduplicates concurrent scans and accrual flags. */
export async function scanCancelledEarnings(tx: Prisma.TransactionClient, driverId: string, actor: Actor, cursor?: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${driverId}))`
  const entries = await tx.earningEntry.findMany({ where: { driverId, dutySessionId: null, type: { in: completedRideTypes }, ride: { OR: [{ state: 'CANCELLED' }, { events: { some: { eventType: 'RIDE_CANCELLED' } } }] } },
    select: { id: true, amountMinor: true, status: true }, orderBy: { id: 'asc' }, take: 201, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) })
  let flagged = 0
  for (const entry of entries.slice(0, 200)) if (await flagRecordedEarning(tx, entry, 'CANCELLED_RIDE_RECONCILIATION_REQUIRED', actor)) flagged++
  return { inspected: Math.min(entries.length, 200), flagged, nextCursor: entries.length > 200 ? entries[199]!.id : null, financialRecordsChanged: 0 }
}
