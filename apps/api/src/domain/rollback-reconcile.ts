/**
 * Run after returning from an earlier release. Its rides, duty sessions and proofs are all kept;
 * this pays them by the approved plans and withdraws plays no screen was authorized for.
 * Rates come only from plans, so it can activate none.
 */
import type { PrismaClient } from '@prisma/client'
import { accrueDuty, accrueRide } from './compensation.js'
import { maxPlaybackAgeDays, playbackRefusal } from './playback-authorization.js'
import { MANIFEST_AUTHORIZATION_LEASE_MS } from './campaign-eligibility.js'

export async function reconcileRollback(db: PrismaClient, since: Date, apply: boolean, now = new Date()) {
  // Proofs first: an incentive is worked out from the proofs that survive.
  const proofs = await db.proofOfPlay.findMany({ where: { playbackStartedAt: { gte: since }, status: 'VALID', campaignId: { not: null } }, select: { id: true, displayId: true, campaignId: true, playbackStartedAt: true } })
  const windows = new Map<string, Awaited<ReturnType<typeof db.deliveryAuthorization.findMany>>>()
  const uncovered = new Map<string, string[]>()
  for (const proof of proofs) {
    if (!/^[0-9a-f-]{36}$/i.test(proof.campaignId!)) continue
    const key = `${proof.displayId}:${proof.campaignId}`
    if (!windows.has(key)) windows.set(key, await db.deliveryAuthorization.findMany({ where: { displayId: proof.displayId, campaignId: proof.campaignId! } }))
    const reason = playbackRefusal(windows.get(key)!, proof.playbackStartedAt, now, MANIFEST_AUTHORIZATION_LEASE_MS, maxPlaybackAgeDays())
    if (reason) uncovered.set(reason, [...uncovered.get(reason) ?? [], proof.id])
  }
  if (apply) for (const [invalidReason, ids] of uncovered) await db.proofOfPlay.updateMany({ where: { id: { in: ids } }, data: { status: 'REJECTED', invalidReason } })

  // Held by the database, plus any ride that completed without its earning being written.
  const held = await db.earningEntry.findMany({ where: { type: 'LEGACY_HELD', status: 'HELD', createdAt: { gte: since }, rideId: { not: null } }, select: { rideId: true } })
  const unpaid = await db.ride.findMany({ where: { state: 'COMPLETED', completedAt: { gte: since }, earnings: { none: {} } }, select: { id: true } })
  const rideIds = [...new Set([...held.map(entry => entry.rideId!), ...unpaid.map(ride => ride.id)])]
  const sessions = await db.dutySession.findMany({ where: { endedAt: { gte: since } }, select: { id: true } })
  if (apply) {
    for (const rideId of rideIds) await db.$transaction(async tx => {
      // Historical held money needs an explicit Finance decision before replacement accrual.
      if (held.some(entry => entry.rideId === rideId)) {
        const action = 'ROLLBACK_EARNING_RECONCILIATION_REQUIRED'
        if (!await tx.auditLog.findFirst({ where: { action, entityType: 'Ride', entityId: rideId }, select: { id: true } })) {
          await tx.auditLog.create({ data: { actorRole: 'SYSTEM', action, entityType: 'Ride', entityId: rideId, after: { reason: 'LEGACY_HELD_EARNING_REQUIRES_FINANCE_REVIEW' } } })
        }
      } else await accrueRide(tx, rideId)
    })
    for (const session of sessions) await db.$transaction(tx => accrueDuty(tx, session.id))
  }

  // Never completed, so nothing accrues for them: someone has to decide.
  // Whenever it began: the earlier release also strands rides that were under way when it took over.
  const unfinished = await db.ride.findMany({ where: { state: { notIn: ['COMPLETED', 'PAYMENT_PENDING', 'PAYABLE', 'PAID', 'REVERSED', 'CANCELLED', 'REJECTED', 'FAILED'] } }, select: { id: true }, orderBy: { createdAt: 'asc' } })

  // The earlier web app marks campaigns paid without writing the ledger. Listed for Finance to enter.
  const payments = await db.idempotencyKey.findMany({ where: { scope: 'CAMPAIGN_OFFLINE_PAYMENT', createdAt: { gte: since } }, select: { key: true } })
  const ledgered = new Set((await db.campaignLedgerEntry.findMany({ where: { type: 'PAYMENT', reference: { in: payments.map(item => item.key) } }, select: { reference: true } })).map(item => item.reference))
  return {
    heldRides: rideIds.length, dutySessions: sessions.length, unfinishedRides: unfinished.map(ride => ride.id),
    uncoveredProofs: [...uncovered.values()].reduce((sum, ids) => sum + ids.length, 0),
    paymentsMissingFromLedger: payments.map(item => item.key).filter(key => !ledgered.has(key)),
  }
}
