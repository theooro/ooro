/**
 * Earnings:  PENDING → VERIFIED → AVAILABLE   (or REVERSED before release)
 * Payouts:   REQUESTED → UNDER_REVIEW → PROCESSING → COMPLETED (paid)
 *            REJECTED before processing, FAILED from processing, REVERSED after payment.
 * Staff take every step and each is audited. Nothing here moves money: a payment is made outside
 * the platform and recorded with its transfer reference.
 */
import type { Prisma } from '@prisma/client'
import { ApiError, notFound } from '../errors.js'
import { secondPerson } from './second-person.js'
import { lockDriver } from './driver-consent.js'
import { driverBalance } from './payout-balance.js'
import { heldAvailableEarningAmount } from './earning-reconciliation.js'

export const MONEY_ROLES = ['SUPER_ADMIN', 'FINANCE']
type Actor = { userId: string; role: string }

const EARNING_STEPS = { verify: { from: ['PENDING'], to: 'VERIFIED' }, release: { from: ['VERIFIED'], to: 'AVAILABLE' }, reverse: { from: ['PENDING', 'VERIFIED', 'HELD'], to: 'REVERSED' } } as const
export type EarningStep = keyof typeof EARNING_STEPS

const PAYOUT_STEPS: Record<string, string[]> = {
  UNDER_REVIEW: ['REQUESTED'], PROCESSING: ['UNDER_REVIEW'], COMPLETED: ['PROCESSING'],
  REJECTED: ['REQUESTED', 'UNDER_REVIEW'], FAILED: ['PROCESSING'], REVERSED: ['COMPLETED'],
}
export const PAYOUT_TARGETS = Object.keys(PAYOUT_STEPS) as [string, ...string[]]
/** These give the amount back to the driver's balance. */
export { RELEASING_PAYOUT_STATES } from './money-constants.js'

const audit = (tx: Prisma.TransactionClient, actor: Actor, action: string, entityType: string, entityId: string, before: object, after: object) =>
  tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action, entityType, entityId, before, after } })

export async function moveEarning(tx: Prisma.TransactionClient, id: string, step: EarningStep, actor: Actor, reason?: string) {
  await tx.$queryRaw`SELECT 1 FROM "EarningEntry" WHERE id = ${id}::uuid FOR UPDATE`
  const entry = await tx.earningEntry.findUnique({ where: { id } })
  if (!entry) throw notFound('Earning not found')
  const rule = EARNING_STEPS[step]
  if (entry.status === rule.to) return entry
  if (!(rule.from as readonly string[]).includes(entry.status)) throw new ApiError('EARNING_STATE', `An earning that is ${entry.status} cannot be ${step}d`, 409)
  if (step === 'reverse' && !reason) throw new ApiError('REASON_REQUIRED', 'Say why the earning is reversed', 422)
  if (step === 'verify') secondPerson(actor.userId, entry.createdBy)
  if (step === 'release') secondPerson(actor.userId, entry.createdBy, entry.verifiedBy)
  // Each component is checked against what it pays for. Base and ride pay never depend on a screen.
  if ((step === 'verify' || step === 'release') && entry.rideId) {
    const ride = await tx.ride.findUnique({ where: { id: entry.rideId }, select: { state: true, driverId: true, events: { where: { eventType: 'RIDE_CANCELLED' }, select: { id: true }, take: 1 } } })
    if (ride?.state !== 'COMPLETED' || ride.driverId !== entry.driverId || ride.events.length) throw new ApiError('RIDE_NOT_VERIFIED', 'The ride behind this earning does not reconcile', 409)
    const needs = entry.type === 'OORO_FUNDED_INCENTIVE' ? { invalidReason: 'AUTHORIZATION_ENDED' } : ['AD_INCENTIVE', 'AD_EARNING'].includes(entry.type) ? { status: 'VALID' } : null
    if (needs && !await tx.proofOfPlay.count({ where: { rideId: entry.rideId, playbackCompleted: true, timingVerified: true, campaignId: { not: null }, creativeId: { not: null }, ...needs } })) throw new ApiError('PLAYBACK_NOT_VERIFIED', 'No eligible playback supports this incentive', 409)
  }
  if (step === 'verify' && entry.dutySessionId) {
    const session = await tx.dutySession.findUnique({ where: { id: entry.dutySessionId }, select: { driverId: true, endedAt: true } })
    if (!session?.endedAt || session.driverId !== entry.driverId) throw new ApiError('DUTY_NOT_VERIFIED', 'The duty session behind this earning does not reconcile', 409)
  }
  const updated = await tx.earningEntry.update({ where: { id }, data: { status: rule.to, ...(step === 'verify' ? { verifiedBy: actor.userId } : {}), ...(step === 'release' ? { availableAt: new Date(), releasedBy: actor.userId } : {}) } })
  await audit(tx, actor, `EARNING_${rule.to}`, 'EarningEntry', id, { status: entry.status }, { status: rule.to, amountMinor: entry.amountMinor.toString(), reason: reason ?? null })
  return updated
}

export async function movePayout(tx: Prisma.TransactionClient, id: string, input: { to: string; reference?: string; reason?: string }, actor: Actor) {
  await tx.$queryRaw`SELECT 1 FROM "Payout" WHERE id = ${id}::uuid FOR UPDATE`
  const payout = await tx.payout.findUnique({ where: { id } })
  if (!payout) throw notFound('Payout not found')
  await lockDriver(tx, payout.driverId)
  const reference = input.reference?.trim().toUpperCase() || undefined
  // Repeating a step that already happened is a success, unless it names a different transfer.
  if (payout.status === input.to && (input.to !== 'COMPLETED' || !reference || reference === payout.providerRef)) return payout
  if (!PAYOUT_STEPS[input.to]?.includes(payout.status)) throw new ApiError('PAYOUT_STATE', `A payout that is ${payout.status} cannot become ${input.to}`, 409)
  if (input.to === 'COMPLETED' && !reference) throw new ApiError('REFERENCE_REQUIRED', 'Enter the bank or UPI reference of the transfer', 422)
  if (['REJECTED', 'FAILED', 'REVERSED'].includes(input.to) && !input.reason) throw new ApiError('REASON_REQUIRED', 'Say why', 422)
  if (input.to === 'COMPLETED' && await tx.payout.findFirst({ where: { providerRef: reference, id: { not: id } }, select: { id: true } })) throw new ApiError('REFERENCE_USED', 'This transfer reference already paid another payout', 409)
  // Money leaves only for an account that is verified now, by somebody other than the person releasing it.
  if (input.to === 'PROCESSING' || input.to === 'COMPLETED') {
    const method = await tx.payoutMethod.findUniqueOrThrow({ where: { id: payout.payoutMethodId } })
    if (!method.verified || method.status !== 'VERIFIED' || !method.reviewedBy) throw new ApiError('PAYOUT_METHOD_UNVERIFIED', 'The payout account is not verified', 409)
    secondPerson(actor.userId, method.reviewedBy, ...(input.to === 'PROCESSING' ? [payout.reviewedBy] : []))
  }
  if (input.to === 'PROCESSING' && (await driverBalance(tx, payout.driverId)).availableBalanceMinor < 0n) {
    throw new ApiError('PAYOUT_RECONCILIATION_HOLD', 'Available funds are under Finance reconciliation; this payout cannot start processing', 409)
  }
  const updated = await tx.payout.update({ where: { id }, data: { status: input.to, ...(input.to === 'UNDER_REVIEW' ? { reviewedBy: actor.userId } : {}), ...(input.to === 'PROCESSING' ? { approvedBy: actor.userId } : {}), ...(input.to === 'COMPLETED' ? { providerRef: reference } : {}), ...(input.reason ? { failureReason: input.reason } : {}) } })
  await audit(tx, actor, `PAYOUT_${input.to}`, 'Payout', id, { status: payout.status }, { status: input.to, amountMinor: payout.amountMinor.toString(), reference: reference ?? null, reason: input.reason ?? null })
  return updated
}

export async function reconcileDriver(tx: Prisma.TransactionClient, driverId: string) {
  const earnings = await tx.earningEntry.groupBy({ by: ['status'], where: { driverId }, _sum: { amountMinor: true } })
  const payouts = await tx.payout.groupBy({ by: ['status'], where: { driverId }, _sum: { amountMinor: true } })
  const total = (rows: Array<{ status: string; _sum: { amountMinor: bigint | null } }>, ...statuses: string[]) => rows.reduce((sum, row) => statuses.includes(row.status) ? sum + (row._sum.amountMinor ?? 0n) : sum, 0n)
  const released = total(earnings, 'AVAILABLE'), heldForReconciliation = await heldAvailableEarningAmount(tx, driverId), paid = total(payouts, 'COMPLETED'), reserved = total(payouts, 'REQUESTED', 'UNDER_REVIEW', 'PROCESSING')
  const available = released - heldForReconciliation - paid - reserved
  return { pending: total(earnings, 'PENDING'), verified: total(earnings, 'VERIFIED'), released, heldForReconciliation, reserved, paid, available, balanced: available >= 0n }
}
