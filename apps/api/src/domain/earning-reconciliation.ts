/**
 * Finds earnings that the pay rules would not give today, and lists them for Finance. It only ever
 * writes flags and their audit records: no amount or status on the ledger changes here.
 *
 *   CANCELLED_RIDE           completed-ride pay on a cancelled ride
 *   AD_INCENTIVE_OVER_BOUND  more than the time plays covered within the ride, at the plan's rate
 *   BASE_OVER_DAILY_CAP      ride-basis base pay beyond the plan's daily cap
 *   DUPLICATE_RIDE_EARNING   a second entry of the same kind for one ride
 */
import type { EarningEntry, Prisma, PrismaClient } from '@prisma/client'
import { ApiError, notFound } from '../errors.js'
import { cancelledRide, planRules, rideAdMinutes, type PlanRules } from './compensation.js'

type Actor = { userId: string; role: string }
type Found = { entry: EarningEntry; reason: string; expected: bigint }

const PAGE = 500
const DAY = 86_400_000
const AD_TYPES = ['AD_INCENTIVE', 'OORO_FUNDED_INCENTIVE']
const istDay = (at: Date) => Math.floor((at.getTime() + 19_800_000) / DAY)
const worked = (entry: EarningEntry) => entry.workedAt ?? entry.createdAt
const oldestFirst = (a: EarningEntry, b: EarningEntry) => +a.createdAt - +b.createdAt || (a.id < b.id ? -1 : 1)
// Reversed pay is already dealt with, and a zero entry pays nothing.
const live = { status: { not: 'REVERSED' }, amountMinor: { gt: 0 } } satisfies Prisma.EarningEntryWhereInput

/** One driver's ride earnings judged together, since duplicates and the daily cap span rides. */
async function judge(db: Prisma.TransactionClient, driverId: string, rulesOf: (planId: string | null) => PlanRules | undefined) {
  const entries = (await db.earningEntry.findMany({ where: { driverId, ...live } })).sort(oldestFirst)
  const rideIds = [...new Set(entries.flatMap(entry => entry.rideId ? [entry.rideId] : []))]
  const rides = new Map((await db.ride.findMany({ where: { id: { in: rideIds } }, select: { id: true, startedAt: true, completedAt: true } })).map(ride => [ride.id, ride]))
  const cancelled = new Set((await db.ride.findMany({ where: { id: { in: rideIds }, ...cancelledRide }, select: { id: true } })).map(ride => ride.id))
  const found: Found[] = [], seen = new Set<string>(), baseByDay = new Map<number, number>()
  const minutes = new Map<string, Awaited<ReturnType<typeof rideAdMinutes>> | null>()
  let unverifiable = 0

  /** Null when proofs of the ride's days have been pruned: what it covered can no longer be worked out. */
  const covered = async (rideId: string) => {
    if (!minutes.has(rideId)) {
      const ride = rides.get(rideId)!
      const pruned = ride.startedAt && ride.completedAt && await db.proofArchive.count({ where: { proofsPruned: { gt: 0 }, day: { gte: new Date(Math.floor(+ride.startedAt / DAY - 1) * DAY), lte: ride.completedAt } } })
      minutes.set(rideId, pruned ? null : await rideAdMinutes(db, rideId, ride))
    }
    return minutes.get(rideId)!
  }

  for (const entry of entries) {
    const flag = (reason: string, expected: bigint) => found.push({ entry, reason, expected })
    if (entry.rideId && cancelled.has(entry.rideId)) { flag('CANCELLED_RIDE', 0n); continue }
    if (entry.rideId) {
      // The earlier single advertising entry is the same kind of pay as the incentive that replaced it.
      const kind = `${entry.rideId}:${entry.type === 'AD_EARNING' ? 'AD_INCENTIVE' : entry.type}`
      if (seen.has(kind)) { flag('DUPLICATE_RIDE_EARNING', 0n); continue }
      seen.add(kind)
    }
    const rules = rulesOf(entry.planId)
    if (entry.type === 'BASE_COMPENSATION') {
      // Duty pay takes a place in the day's cap too, but only ride pay is flagged here.
      const day = istDay(worked(entry)), taken = baseByDay.get(day) ?? 0
      if (entry.rideId && rules && taken >= rules.maxBasePerDay) flag('BASE_OVER_DAILY_CAP', 0n)
      else baseByDay.set(day, taken + 1)
    } else if (entry.rideId && AD_TYPES.includes(entry.type)) {
      const time = rules && await covered(entry.rideId)
      if (!rules || !time) { unverifiable += 1; continue }
      const bound = BigInt(entry.type === 'AD_INCENTIVE' ? time.validMinutes * rules.adPerMinutePaise : rules.compensateCachedPlays ? time.cachedMinutes * rules.adPerMinutePaise : 0)
      if (entry.amountMinor > bound) flag('AD_INCENTIVE_OVER_BOUND', bound)
    }
  }
  return { found, unverifiable }
}

/** Safe to repeat and to run twice at once: an earning is flagged once per reason. */
export async function scanEarnings(db: PrismaClient, actor: Actor) {
  const plans = new Map((await db.compensationPlan.findMany({ select: { id: true, rules: true } })).map(plan => [plan.id, planRules.safeParse(plan.rules).data]))
  let flagged = 0, unverifiable = 0, drivers = 0, cursor: string | undefined
  for (;;) {
    const page = await db.earningEntry.findMany({ where: { ...live, ...(cursor ? { driverId: { gt: cursor } } : {}) }, distinct: ['driverId'], orderBy: { driverId: 'asc' }, take: PAGE, select: { driverId: true } })
    if (!page.length) break
    for (const { driverId } of page) {
      await db.$transaction(async tx => {
        const result = await judge(tx, driverId, planId => planId ? plans.get(planId) : undefined)
        unverifiable += result.unverifiable
        if (!result.found.length) return
        const added = await tx.earningReconciliationFlag.createManyAndReturn({ skipDuplicates: true, data: result.found.map(({ entry, reason, expected }) => ({ earningEntryId: entry.id, driverId, rideId: entry.rideId, reason, recordedAmountMinor: entry.amountMinor, expectedAmountMinor: expected, entryStatus: entry.status })) })
        flagged += added.length
        if (added.length) await tx.auditLog.createMany({ data: added.map(flag => ({ actorId: actor.userId, actorRole: actor.role, action: 'EARNING_FLAGGED', entityType: 'EarningEntry', entityId: flag.earningEntryId, after: { flagId: flag.id, reason: flag.reason, recordedPaise: flag.recordedAmountMinor.toString(), expectedPaise: flag.expectedAmountMinor.toString(), status: flag.entryStatus } })) })
      }, { timeout: 60_000 })
    }
    drivers += page.length
    cursor = page.at(-1)!.driverId
  }
  return { drivers, flagged, unverifiable }
}

/** Records what Finance decided. Acting on it is a separate, audited ledger step. */
export async function reviewFlag(tx: Prisma.TransactionClient, id: string, note: string, actor: Actor) {
  const { count } = await tx.earningReconciliationFlag.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'REVIEWED', decisionNote: note, reviewedBy: actor.userId, reviewedAt: new Date() } })
  const flag = await tx.earningReconciliationFlag.findUnique({ where: { id } })
  if (!flag) throw notFound('Flag not found')
  if (!count) {
    if (flag.reviewedBy === actor.userId && flag.decisionNote === note) return flag
    throw new ApiError('FLAG_ALREADY_REVIEWED', 'This flag already has a decision', 409)
  }
  await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: 'EARNING_FLAG_REVIEWED', entityType: 'EarningEntry', entityId: flag.earningEntryId, before: { status: 'OPEN' }, after: { flagId: id, status: 'REVIEWED', note } } })
  return flag
}
