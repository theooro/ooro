import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from './prisma.js'
import { accrueDuty, accrueRide, approveAssignment, approvePlan, createPlan, proposeAssignment } from './domain/compensation.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')
const rules = { basePaise: 300_00, baseBasis: 'DUTY_SESSION' as 'DUTY_SESSION' | 'RIDE', minDutyMinutes: 60, maxBasePerDay: 1, ridePaise: 20_00, adPerMinutePaise: 1_00, compensateCachedPlays: true }
const run = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => prisma.$transaction(work)

async function fixture(plan: Partial<typeof rules> | null = {}) {
  const admin = await prisma.user.create({ data: { role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const driver = await prisma.driver.create({ data: { user: { create: { role: 'DRIVER', accountStatus: 'ACTIVE' } } } })
  const actor = { userId: admin.id, role: 'SUPER_ADMIN' }
  const boss = await prisma.user.create({ data: { role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  process.env.OORO_PRIMARY_OWNER_USER_ID = boss.id
  const owner = { userId: boss.id, role: 'SUPER_ADMIN' }
  let planId = ''
  if (plan) {
    planId = (await run(tx => createPlan(tx, { name: `Synthetic ${randomUUID()}`, rules: { ...rules, ...plan } }, actor))).id
    await run(tx => approvePlan(tx, planId, owner))
    const assignment = await run(tx => proposeAssignment(tx, { planId, driverId: driver.id, effectiveFrom: new Date(Date.now() - 86_400_000) }, actor))
    await run(tx => approveAssignment(tx, assignment.id, owner))
  }
  const duty = (minutes: number, endedMinutesAgo = 0) => prisma.dutySession.create({ data: { driverId: driver.id, status: 'ENDED', startedAt: new Date(Date.now() - (minutes + endedMinutesAgo) * 60_000), endedAt: new Date(Date.now() - endedMinutesAgo * 60_000) } })
  const ride = () => prisma.ride.create({ data: { driverId: driver.id, provider: 'OORO_NATIVE', source: 'SYNTHETIC', state: 'COMPLETED', startedAt: new Date(Date.now() - 3_600_000), completedAt: new Date() } })
  const display = await prisma.display.create({ data: { deviceId: `comp-${randomUUID()}`, name: 'Synthetic' } })
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic comp ${randomUUID()}` } })
  const creative = await prisma.creative.create({ data: { campaignId: campaign.id, name: 'c', type: 'IMAGE', durationSeconds: 60 } })
  let slot = 0
  const play = (rideId: string, status = 'VALID', invalidReason: string | null = null, playbackStartedAt = new Date(Date.now() - ++slot * 120_000)) => prisma.proofOfPlay.create({ data: { proofId: randomUUID(), rideId, displayId: display.id, campaignId: campaign.id, creativeId: creative.id, playbackStartedAt, playbackEndedAt: new Date(+playbackStartedAt + 60_000), expectedDuration: 60, actualDuration: 60, playbackCompleted: true, status, invalidReason } })
  const earned = async () => (await prisma.earningEntry.findMany({ where: { driverId: driver.id }, orderBy: [{ type: 'asc' }, { createdAt: 'asc' }] })).map(entry => `${entry.type}:${entry.amountMinor}`)
  return { driver, actor, duty, ride, play, earned, planId }
}

test('without an approved plan nothing is earned', { skip: !enabled }, async () => {
  const f = await fixture(null)
  const ride = await f.ride()
  await f.play(ride.id)
  await run(tx => accrueRide(tx, ride.id))
  await run(async tx => accrueDuty(tx, (await f.duty(120)).id))
  assert.deepEqual(await f.earned(), [])
})

test('base and ride pay need no advertising; the incentive needs eligible plays', { skip: !enabled }, async () => {
  const f = await fixture()
  const session = await f.duty(61), ride = await f.ride()
  await Promise.all([1, 2, 3].flatMap(() => [run(tx => accrueDuty(tx, session.id)), run(tx => accrueRide(tx, ride.id))]))
  assert.deepEqual(await f.earned(), ['BASE_COMPENSATION:30000', 'RIDE_EARNING:2000'])
  await f.play(ride.id); await f.play(ride.id)
  await f.play(ride.id, 'REJECTED', 'AUTHORIZATION_ENDED')
  await f.play(ride.id, 'REJECTED', 'AUTHORIZATION_EXPIRED')
  await run(tx => accrueRide(tx, ride.id))
  assert.deepEqual(await f.earned(), ['AD_INCENTIVE:200', 'BASE_COMPENSATION:30000', 'OORO_FUNDED_INCENTIVE:100', 'RIDE_EARNING:2000'])
})

test('cached plays are paid by OORO only when the plan says so', { skip: !enabled }, async () => {
  const f = await fixture({ compensateCachedPlays: false, ridePaise: 0 })
  const ride = await f.ride()
  await f.play(ride.id, 'REJECTED', 'AUTHORIZATION_ENDED')
  await run(tx => accrueRide(tx, ride.id))
  assert.deepEqual(await f.earned(), [])
})

test('short sessions earn no base, and one day earns it only as often as the plan allows', { skip: !enabled }, async () => {
  const f = await fixture()
  const short = await f.duty(59), first = await f.duty(60, 1), second = await f.duty(60)
  for (const session of [short, first, second, second]) await run(tx => accrueDuty(tx, session.id))
  assert.deepEqual(await f.earned(), ['BASE_COMPENSATION:30000'])
})

test('a plan must be approved by the owner before it can be assigned', { skip: !enabled }, async () => {
  const f = await fixture(null)
  const plan = await run(tx => createPlan(tx, { name: `Draft ${randomUUID()}`, rules }, { userId: f.actor.userId, role: 'FINANCE' }))
  await assert.rejects(run(tx => proposeAssignment(tx, { planId: plan.id, driverId: f.driver.id, effectiveFrom: new Date() }, f.actor)), /approved/)
  await assert.rejects(run(tx => approvePlan(tx, plan.id, f.actor)), /owner/i)
})

test('ride-basis base pay stops at the daily cap, also when rides complete together', { skip: !enabled }, async () => {
  const f = await fixture({ baseBasis: 'RIDE', maxBasePerDay: 1, ridePaise: 0 })
  const rides = [await f.ride(), await f.ride(), await f.ride()]
  await Promise.all(rides.map(ride => run(tx => accrueRide(tx, ride.id))))
  for (const ride of rides) await run(tx => accrueRide(tx, ride.id))
  assert.deepEqual(await f.earned(), ['BASE_COMPENSATION:30000'])
})

test('advertising pays for the time plays covered within the ride, however many proofs say so', { skip: !enabled }, async () => {
  const f = await fixture({ baseBasis: 'RIDE', basePaise: 0, ridePaise: 0, adPerMinutePaise: 50_00 })
  const short = await f.ride(), started = new Date(Date.now() - 5_000)
  await prisma.ride.update({ where: { id: short.id }, data: { startedAt: started, completedAt: new Date() } })
  for (let index = 0; index < 50; index += 1) await f.play(short.id, 'VALID', null, started)
  await run(tx => accrueRide(tx, short.id))
  assert.deepEqual(await f.earned(), [])
})

test('overlapping, outside and late plays are each counted once', { skip: !enabled }, async () => {
  const f = await fixture({ baseBasis: 'RIDE', basePaise: 0, ridePaise: 0 })
  const ride = await f.ride()
  const at = (seconds: number) => new Date(+ride.completedAt! - 600_000 + seconds * 1000)
  await prisma.ride.update({ where: { id: ride.id }, data: { startedAt: at(0) } })
  // 0-90 s covered twice over; half of the next play falls before the ride and one is wholly after it.
  for (const second of [0, 0, 30]) await f.play(ride.id, 'VALID', null, at(second))
  await f.play(ride.id, 'VALID', null, at(-30))
  await f.play(ride.id, 'VALID', null, at(900))
  await run(tx => accrueRide(tx, ride.id))
  assert.deepEqual(await f.earned(), ['AD_INCENTIVE:100'])
  // Proofs that arrive later: one adds 90-150 s; a cached one over the same time adds nothing, one after it does.
  await f.play(ride.id, 'VALID', null, at(90))
  await f.play(ride.id, 'REJECTED', 'AUTHORIZATION_ENDED', at(90))
  await f.play(ride.id, 'REJECTED', 'AUTHORIZATION_ENDED', at(300))
  await Promise.all([1, 2, 3, 4].map(() => run(tx => accrueRide(tx, ride.id))))
  assert.deepEqual(await f.earned(), ['AD_INCENTIVE:100', 'OORO_FUNDED_INCENTIVE:100'])
  const existing = await prisma.earningEntry.findUniqueOrThrow({ where: { sourceKey: `ride:${ride.id}:AD_INCENTIVE` } })
  const review = await prisma.auditLog.findMany({ where: { action: 'EARNING_RECONCILIATION_REQUIRED', entityType: 'EarningEntry', entityId: existing.id } })
  assert.equal(review.length, 1, 'concurrent late proofs create one reconciliation flag')
  assert.deepEqual(review[0]!.before, { amountMinor: '100', status: 'PENDING' })
  assert.deepEqual(review[0]!.after, { proposedAmountMinor: '200', reason: 'ACCRUAL_DIFFERS_FROM_RECORDED_EARNING' })
})


test('historical contradictory durations cannot earn more than observed elapsed time', { skip: !enabled }, async () => {
  const f = await fixture({ baseBasis: 'RIDE', basePaise: 0, ridePaise: 0 })
  const ride = await f.ride()
  const proof = await f.play(ride.id)
  await prisma.proofOfPlay.update({ where: { id: proof.id }, data: { playbackEndedAt: new Date(+proof.playbackStartedAt + 1000) } })
  await run(tx => accrueRide(tx, ride.id))
  assert.deepEqual(await f.earned(), [])
  // An old incorrect earning remains intact and is flagged for Finance when recalculated.
  const old = await prisma.earningEntry.create({ data: { driverId: f.driver.id, rideId: ride.id, type: 'AD_INCENTIVE', amountMinor: 100n, status: 'PENDING', sourceKey: `ride:${ride.id}:AD_INCENTIVE` } })
  await run(tx => accrueRide(tx, ride.id))
  assert.equal((await prisma.earningEntry.findUniqueOrThrow({ where: { id: old.id } })).amountMinor, 100n)
  assert.ok(await prisma.auditLog.findFirst({ where: { entityType: 'EarningEntry', entityId: old.id, action: 'EARNING_RECONCILIATION_REQUIRED' } }))
  assert.equal((await prisma.proofOfPlay.findUniqueOrThrow({ where: { id: proof.id } })).actualDuration, 60)
})
