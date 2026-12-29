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
  const ride = () => prisma.ride.create({ data: { driverId: driver.id, provider: 'OORO_NATIVE', source: 'SYNTHETIC', state: 'COMPLETED', completedAt: new Date() } })
  const display = await prisma.display.create({ data: { deviceId: `comp-${randomUUID()}`, name: 'Synthetic' } })
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic comp ${randomUUID()}` } })
  const creative = await prisma.creative.create({ data: { campaignId: campaign.id, name: 'c', type: 'IMAGE', durationSeconds: 60 } })
  const play = (rideId: string, status = 'VALID', invalidReason: string | null = null) => prisma.proofOfPlay.create({ data: { proofId: randomUUID(), rideId, displayId: display.id, campaignId: campaign.id, creativeId: creative.id, playbackStartedAt: new Date(), expectedDuration: 60, actualDuration: 60, playbackCompleted: true, status, invalidReason } })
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
