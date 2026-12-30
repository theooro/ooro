import type { Prisma } from '@prisma/client'

type Actor = { userId?: string; role: string }
type Recorded = { id: string; amountMinor: bigint; status: string }
const completedRideTypes = ['BASE_COMPENSATION', 'RIDE_EARNING', 'AD_INCENTIVE', 'OORO_FUNDED_INCENTIVE', 'AD_EARNING']

/** Amount still marked AVAILABLE but held by a reconciliation flag or ride cancellation evidence. */
export async function heldAvailableEarningAmount(tx: Prisma.TransactionClient, driverId: string) {
  const [held] = await tx.$queryRaw<Array<{ amountMinor: bigint }>>`
    SELECT COALESCE(SUM(e."amountMinor"), 0)::bigint AS "amountMinor"
    FROM "EarningEntry" e
    WHERE e."driverId" = ${driverId}::uuid AND e."status" = 'AVAILABLE'
      AND (
        EXISTS (
          SELECT 1 FROM "AuditLog" a
          WHERE a."action" = 'EARNING_RECONCILIATION_REQUIRED'
            AND a."entityType" = 'EarningEntry' AND a."entityId" = e."id"::text
        )
        OR EXISTS (
          SELECT 1 FROM "Ride" r
          WHERE r."id" = e."rideId"
            AND (r."state" = 'CANCELLED' OR EXISTS (
              SELECT 1 FROM "RideEvent" re
              WHERE re."rideId" = r."id" AND re."eventType" = 'RIDE_CANCELLED'
            ))
        )
      )`
  return held?.amountMinor ?? 0n
}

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
