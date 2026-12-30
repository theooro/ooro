/**
 * Driver pay, from a plan agreed with the driver. No rate is built in: without an approved plan in
 * force nothing accrues. Components are separate entries:
 *
 *   BASE_COMPENSATION      per verified duty session or per completed ride; no advertising needed
 *   RIDE_EARNING           per completed, verified ride
 *   AD_INCENTIVE           verified minutes of the ride covered by eligible playback, chargeable to advertising
 *   OORO_FUNDED_INCENTIVE  minutes a screen played from cache after the advertiser's cutoff, inside its
 *                          lease; paid by OORO and never billed
 *   BONUS, ADJUSTMENT      entered by Finance with a reason
 */
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { ApiError, notFound } from '../errors.js'
import { isPrimaryOwner, ownerOnly } from './account-owner.js'
import { secondPerson } from './second-person.js'
import { payableProofSeconds } from './proof-policy.js'
import { flagCancelledRideEarnings, flagRecordedEarning } from './earning-reconciliation.js'
import { earningCoveredMinutes, earningIntervalMetadata, recordedEarningIntervals, uncreditedEarningIntervals, unionEarningIntervals, type EarningInterval } from './earning-coverage.js'

type Tx = Prisma.TransactionClient
type Actor = { userId: string; role: string }

const paise = z.number().int().min(0).max(1_000_000_00)
export const planRules = z.object({
  basePaise: paise, baseBasis: z.enum(['DUTY_SESSION', 'RIDE']), minDutyMinutes: z.number().int().min(0).max(1440), maxBasePerDay: z.number().int().min(1).max(100),
  ridePaise: paise, adPerMinutePaise: paise, compensateCachedPlays: z.boolean(),
}).strict()
export type PlanRules = z.infer<typeof planRules>

const audit = (tx: Tx, actor: Actor, action: string, entityType: string, entityId: string, after: Prisma.InputJsonValue) =>
  tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action, entityType, entityId, after } })

const ownerApproves = (actor: Actor) => { if (actor.role !== 'SUPER_ADMIN' || !isPrimaryOwner(actor.userId)) throw ownerOnly() }
// The owner approves, so the owner cannot also be the one who proposes.
const notTheOwner = (actor: Actor) => { if (isPrimaryOwner(actor.userId)) throw new ApiError('SECOND_PERSON_REQUIRED', 'You approve pay changes, so someone else must propose them', 403) }

export async function createPlan(tx: Tx, input: { name: string; rules: PlanRules }, actor: Actor) {
  notTheOwner(actor)
  const plan = await tx.compensationPlan.create({ data: { name: input.name, rules: planRules.parse(input.rules), createdBy: actor.userId } })
  await audit(tx, actor, 'COMPENSATION_PLAN_DRAFTED', 'CompensationPlan', plan.id, plan.rules as Prisma.InputJsonValue)
  return plan
}

export async function approvePlan(tx: Tx, planId: string, actor: Actor) {
  ownerApproves(actor)
  const plan = await tx.compensationPlan.findUnique({ where: { id: planId } })
  if (!plan) throw notFound('Plan not found')
  if (plan.approvedAt) return plan
  secondPerson(actor.userId, plan.createdBy)
  const approved = await tx.compensationPlan.update({ where: { id: planId }, data: { approvedBy: actor.userId, approvedAt: new Date() } })
  await audit(tx, actor, 'COMPENSATION_PLAN_APPROVED', 'CompensationPlan', planId, plan.rules as Prisma.InputJsonValue)
  return approved
}

/** A change to what a driver is paid: proposed here, in force only once the owner approves it. */
export async function proposeAssignment(tx: Tx, input: { planId: string; driverId: string; effectiveFrom: Date }, actor: Actor) {
  notTheOwner(actor)
  await lockDriver(tx, input.driverId)
  const plan = await tx.compensationPlan.findUnique({ where: { id: input.planId } })
  if (!plan?.approvedAt) throw new ApiError('PLAN_NOT_APPROVED', 'Only an approved plan can be assigned', 409)
  if (!await tx.driver.findUnique({ where: { id: input.driverId }, select: { id: true } })) throw notFound('Driver not found')
  const assignment = await tx.driverCompensation.create({ data: { ...input, createdBy: actor.userId } })
  await audit(tx, actor, 'COMPENSATION_PROPOSED', 'DriverCompensation', assignment.id, { driverId: input.driverId, planId: input.planId, effectiveFrom: input.effectiveFrom.toISOString() })
  return assignment
}

/** One plan is in force for a driver at a time; approving another closes the earlier one. */
export async function approveAssignment(tx: Tx, id: string, actor: Actor) {
  ownerApproves(actor)
  const assignment = await tx.driverCompensation.findUnique({ where: { id } })
  if (!assignment) throw notFound('Assignment not found')
  await lockDriver(tx, assignment.driverId)
  const current = await tx.driverCompensation.findUniqueOrThrow({ where: { id } })
  if (current.approvedAt) return current
  secondPerson(actor.userId, current.createdBy)
  const approved = { driverId: current.driverId, approvedAt: { not: null } }
  if (await tx.driverCompensation.findFirst({ where: { ...approved, effectiveFrom: { gte: current.effectiveFrom } } })) throw new ApiError('PLAN_OVERLAP', 'A plan already starts on or after that date', 409)
  await tx.driverCompensation.updateMany({ where: { ...approved, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: current.effectiveFrom } }] }, data: { effectiveUntil: current.effectiveFrom } })
  const updated = await tx.driverCompensation.update({ where: { id }, data: { approvedBy: actor.userId, approvedAt: new Date() } })
  await audit(tx, actor, 'COMPENSATION_APPROVED', 'DriverCompensation', id, { driverId: current.driverId, planId: current.planId, proposedBy: current.createdBy })
  return updated
}

// The same lock ride events take, so accrual cannot race a completing ride.
const lockDriver = (tx: Tx, driverId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${driverId}))`

async function planAt(tx: Tx, driverId: string, at: Date) {
  const assignment = await tx.driverCompensation.findFirst({ where: { driverId, approvedAt: { not: null }, effectiveFrom: { lte: at }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: at } }] } })
  if (!assignment) return null
  const plan = await tx.compensationPlan.findUnique({ where: { id: assignment.planId } })
  return plan?.approvedAt ? { id: plan.id, rules: planRules.parse(plan.rules) } : null
}

type Line = { driverId: string; rideId?: string; dutySessionId?: string; type: string; sourceKey: string; amount: number; planId: string; workedAt?: Date; metadata: Prisma.InputJsonValue }
/** Written once per source. Differences require Finance reconciliation; never rewrite history. */
async function put(tx: Tx, line: Line) {
  const { amount, ...data } = line
  const held = await tx.earningEntry.findUnique({ where: { sourceKey: line.sourceKey } })
  if (!held) { if (amount > 0) await tx.earningEntry.create({ data: { ...data, amountMinor: BigInt(amount), status: 'PENDING' } }) }
  else if (held.amountMinor !== BigInt(amount)) {
    const action = 'EARNING_RECONCILIATION_REQUIRED'
    if (!await tx.auditLog.findFirst({ where: { action, entityType: 'EarningEntry', entityId: held.id }, select: { id: true } })) {
      await tx.auditLog.create({ data: { actorRole: 'SYSTEM', action, entityType: 'EarningEntry', entityId: held.id, before: { amountMinor: held.amountMinor.toString(), status: held.status }, after: { proposedAmountMinor: String(amount), reason: 'ACCRUAL_DIFFERS_FROM_RECORDED_EARNING' } } })
    }
  }
}

export async function accrueRide(tx: Tx, rideId: string) {
  const identity = await tx.ride.findUnique({ where: { id: rideId }, select: { driverId: true } })
  if (!identity) return
  await lockDriver(tx, identity.driverId)
  // Cancellation and completion use this same driver lock. The initial lookup only identifies the
  // lock key; all financial decisions must use state read after the lock is held.
  const ride = await tx.ride.findUnique({ where: { id: rideId }, select: { driverId: true, state: true, startedAt: true, completedAt: true, events: { where: { eventType: 'RIDE_CANCELLED' }, select: { id: true }, take: 1 } } })
  if (!ride || ride.driverId !== identity.driverId) return
  // Advertiser evidence and approved duty pay are independent and remain unchanged.
  if (ride.state === 'CANCELLED' || ride.events.length) {
    await flagCancelledRideEarnings(tx, rideId)
    return
  }
  if (ride.state !== 'COMPLETED' || !ride.completedAt) return
  // Rides paid under the earlier single-entry rule are left as they are.
  const legacy = await tx.earningEntry.findFirst({ where: { rideId, type: { in: ['AD_EARNING', 'LEGACY_HELD'] } }, select: { id: true, amountMinor: true, status: true } })
  if (legacy) {
    await flagRecordedEarning(tx, legacy, 'LEGACY_EARNING_REQUIRES_FINANCE_REVIEW')
    return
  }
  const plan = await planAt(tx, ride.driverId, ride.completedAt)
  if (!plan) return
  const { rules } = plan
  const proofs = await tx.proofOfPlay.findMany({ where: { rideId, campaignId: { not: null }, creativeId: { not: null }, playbackCompleted: true, timingVerified: true, OR: [{ status: 'VALID' }, { invalidReason: 'AUTHORIZATION_ENDED' }] }, select: { status: true, creativeId: true, campaignId: true, playbackStartedAt: true, playbackEndedAt: true, actualDuration: true } })
  const creatives = await tx.creative.findMany({ where: { id: { in: proofs.map(proof => proof.creativeId!) } }, select: { id: true, campaignId: true, durationSeconds: true, asset: { select: { durationSeconds: true } } } })
  // What pays is time on screen during the ride: plays that overlap share it, and a play counts for no
  // longer than its creative lasts, whatever the screen reported.
  const spans = proofs.flatMap(proof => {
    const creative = creatives.find(item => item.id === proof.creativeId && item.campaignId === proof.campaignId)
    if (!creative || !ride.startedAt) return []
    const seconds = payableProofSeconds(proof.playbackStartedAt, proof.playbackEndedAt, proof.actualDuration, creative.asset?.durationSeconds ?? creative.durationSeconds)
    const from = Math.max(+proof.playbackStartedAt, +ride.startedAt), to = Math.min(+proof.playbackStartedAt + seconds * 1000, +ride.completedAt!)
    return to > from ? [{ from, to, valid: proof.status === 'VALID' }] : []
  }).sort((a, b) => a.from - b.from)
  // The driver lock also serializes other rides, including direct/relay duplicates. An immutable
  // earning records which time it consumed; another ride cannot consume that time again.
  const previous = spans.length ? await tx.earningEntry.findMany({ where: {
    driverId: ride.driverId, rideId: { not: rideId }, amountMinor: { gt: 0 },
    type: { in: ['AD_INCENTIVE', 'OORO_FUNDED_INCENTIVE', 'AD_EARNING', 'LEGACY_HELD'] },
    ride: { startedAt: { lt: ride.completedAt }, completedAt: { gt: ride.startedAt! } },
  }, select: { id: true, amountMinor: true, status: true, metadata: true, ride: { select: { startedAt: true, completedAt: true } } } }) : []
  const credited: EarningInterval[] = []
  for (const old of previous) {
    const known = recordedEarningIntervals(old.metadata)
    if (known) credited.push(...known)
    else if (old.ride?.startedAt && old.ride.completedAt) {
      // Historical amounts are untouched. Unknown attribution blocks overlapping new ad pay until
      // Finance reconciles it; guessing that its time is free could pay it for a second time.
      credited.push({ from: +old.ride.startedAt, to: +old.ride.completedAt })
      const action = 'EARNING_RECONCILIATION_REQUIRED'
      if (!await tx.auditLog.findFirst({ where: { action, entityType: 'EarningEntry', entityId: old.id }, select: { id: true } })) {
        await tx.auditLog.create({ data: { actorRole: 'SYSTEM', action, entityType: 'EarningEntry', entityId: old.id,
          before: { amountMinor: old.amountMinor.toString(), status: old.status },
          after: { reason: 'HISTORICAL_AD_COVERAGE_UNKNOWN', overlappingRideId: rideId } } })
      }
    }
  }
  const validSpans = uncreditedEarningIntervals(spans.filter(span => span.valid), credited)
  const cachedSpans = uncreditedEarningIntervals(spans.filter(span => !span.valid), [...credited, ...unionEarningIntervals(spans.filter(span => span.valid))])
  const validMinutes = earningCoveredMinutes(validSpans), cachedMinutes = earningCoveredMinutes(cachedSpans)
  const line = (type: string, amount: number, metadata: Prisma.InputJsonValue = {}) => put(tx, { driverId: ride.driverId, rideId, type, sourceKey: `ride:${rideId}:${type}`, amount, planId: plan.id, workedAt: ride.completedAt!, metadata })
  if (rules.baseBasis === 'RIDE' && await baseAllowed(tx, ride.driverId, ride.completedAt, rules.maxBasePerDay, `ride:${rideId}:BASE_COMPENSATION`)) await line('BASE_COMPENSATION', rules.basePaise)
  await line('RIDE_EARNING', rules.ridePaise)
  await line('AD_INCENTIVE', validMinutes * rules.adPerMinutePaise, { minutes: validMinutes, ...earningIntervalMetadata(validSpans) })
  await line('OORO_FUNDED_INCENTIVE', rules.compensateCachedPlays ? cachedMinutes * rules.adPerMinutePaise : 0, { minutes: cachedMinutes, reason: 'Cached playback after the advertiser cutoff', ...earningIntervalMetadata(cachedSpans) })
}

const istDayStart = (at: Date) => new Date(Math.floor((at.getTime() + 19_800_000) / 86_400_000) * 86_400_000 - 19_800_000)

/** Whether the India day of the work has room for this base entry under the plan's cap. One already written keeps its place. */
async function baseAllowed(tx: Tx, driverId: string, workedAt: Date, cap: number, sourceKey: string) {
  if (await tx.earningEntry.findUnique({ where: { sourceKey }, select: { id: true } })) return true
  const day = istDayStart(workedAt)
  return await tx.earningEntry.count({ where: { driverId, type: 'BASE_COMPENSATION', status: { not: 'REVERSED' }, workedAt: { gte: day, lt: new Date(day.getTime() + 86_400_000) } } }) < cap
}

export async function accrueDuty(tx: Tx, sessionId: string) {
  const session = await tx.dutySession.findUnique({ where: { id: sessionId }, select: { driverId: true, startedAt: true, endedAt: true } })
  if (!session?.endedAt) return
  await lockDriver(tx, session.driverId)
  const plan = await planAt(tx, session.driverId, session.startedAt)
  if (!plan || plan.rules.baseBasis !== 'DUTY_SESSION') return
  if (session.endedAt.getTime() - session.startedAt.getTime() < plan.rules.minDutyMinutes * 60_000) return
  const sourceKey = `duty:${sessionId}:BASE_COMPENSATION`
  if (await tx.earningEntry.findUnique({ where: { sourceKey } })) return
  if (!await baseAllowed(tx, session.driverId, session.startedAt, plan.rules.maxBasePerDay, sourceKey)) return
  await put(tx, { driverId: session.driverId, dutySessionId: sessionId, type: 'BASE_COMPENSATION', sourceKey, amount: plan.rules.basePaise, planId: plan.id, workedAt: session.startedAt, metadata: {} })
}

/** A bonus or correction, entered by a person, once per reference. */
export async function addManualEarning(tx: Tx, input: { driverId: string; type: 'BONUS' | 'ADJUSTMENT'; amountPaise: number; reason: string; reference: string }, actor: Actor) {
  await lockDriver(tx, input.driverId)
  const sourceKey = `manual:${input.reference.trim().toUpperCase()}`
  const held = await tx.earningEntry.findUnique({ where: { sourceKey } })
  if (held) {
    if (held.driverId === input.driverId && held.type === input.type && held.amountMinor === BigInt(input.amountPaise)) return held
    throw new ApiError('REFERENCE_USED', 'This reference is already used', 409)
  }
  if (!await tx.driver.findUnique({ where: { id: input.driverId }, select: { id: true } })) throw notFound('Driver not found')
  const entry = await tx.earningEntry.create({ data: { driverId: input.driverId, type: input.type, amountMinor: BigInt(input.amountPaise), status: 'PENDING', sourceKey, createdBy: actor.userId, metadata: { reason: input.reason, enteredBy: actor.userId } } })
  await audit(tx, actor, `EARNING_${input.type}_ENTERED`, 'EarningEntry', entry.id, { driverId: input.driverId, amountPaise: input.amountPaise, reason: input.reason, reference: input.reference })
  return entry
}
