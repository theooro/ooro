import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { accrueDuty, accrueRide } from './domain/compensation.js'
import { scanCancelledEarnings } from './domain/earning-reconciliation.js'
import { playTotals } from './domain/proof-totals.js'
import { driverBalance, requestPayout } from './domain/payout-balance.js'
import { movePayout } from './domain/money-workflow.js'
import { lockDriver } from './domain/driver-consent.js'
import { config } from './config.js'

const enabled = process.env.OORO_COMMERCIAL_POLICY_TESTS === 'true' && /^postgresql:\/\/[^@]+@127\.0\.0\.1:56510\/ooro_test_continuation(?:\?|$)/.test(process.env.DATABASE_URL ?? '')
test.after(async () => { await prisma.$disconnect() })
async function fixture(basis: 'RIDE' | 'DUTY_SESSION' = 'RIDE') {
  const user = await prisma.user.create({ data: { role: 'DRIVER', accountStatus: 'ACTIVE' } })
  const driver = await prisma.driver.create({ data: { userId: user.id } })
  const plan = await prisma.compensationPlan.create({ data: { name: 'Synthetic policy', approvedBy: user.id, createdBy: user.id, approvedAt: new Date(), rules: { basePaise: basis === 'DUTY_SESSION' ? 700 : 0, baseBasis: basis, minDutyMinutes: 0, maxBasePerDay: 10, ridePaise: 0, adPerMinutePaise: 100, compensateCachedPlays: true } } })
  await prisma.driverCompensation.create({ data: { driverId: driver.id, planId: plan.id, approvedBy: user.id, createdBy: user.id, approvedAt: new Date(), effectiveFrom: new Date('2026-01-01T00:00:00Z') } })
  const display = await prisma.display.create({ data: { name: 'Synthetic screen', deviceId: randomUUID() } })
  const campaign = await prisma.campaign.create({ data: { name: 'Synthetic delivery', status: 'ACTIVE' } })
  const creative = await prisma.creative.create({ data: { campaignId: campaign.id, name: 'Synthetic minute', type: 'IMAGE', durationSeconds: 60 } })
  const start = new Date('2026-12-29T01:00:00Z'), end = new Date(+start + 60_000)
  const ride = () => prisma.ride.create({ data: { driverId: driver.id, displayId: display.id, state: 'COMPLETED', verificationStatus: 'VERIFIED', startedAt: start, completedAt: end, source: 'SYNTHETIC', provider: 'OORO_NATIVE' } })
  const proof = (rideId: string) => prisma.proofOfPlay.create({ data: { proofId: randomUUID(), rideId, displayId: display.id, campaignId: campaign.id, creativeId: creative.id, playbackStartedAt: start, playbackEndedAt: end, expectedDuration: 60, actualDuration: 60, playbackCompleted: true, timingVerified: true, status: 'VALID' } })
  return { user, driver, display, campaign, creative, start, end, ride, proof }
}

test('commercial policy: simultaneous overlapping rides earn the same advertising minute once', { skip: !enabled }, async () => {
  const f = await fixture(), a = await f.ride(), b = await f.ride()
  await Promise.all([f.proof(a.id), f.proof(b.id)])
  await Promise.all([a.id, b.id, a.id, b.id].map(id => prisma.$transaction(tx => accrueRide(tx, id))))
  const entries = await prisma.earningEntry.findMany({ where: { driverId: f.driver.id } })
  assert.equal(entries.length, 1)
  assert.equal(entries[0]!.amountMinor, 100n)
  assert.equal(entries[0]!.type, 'AD_INCENTIVE')
  assert.equal((entries[0]!.metadata as { coverageVersion: number }).coverageVersion, 1)
})

test('commercial policy: cancellation flags original money and preserves advertiser delivery and approved duty pay', { skip: !enabled }, async () => {
  const f = await fixture('DUTY_SESSION'), ride = await f.ride()
  await f.proof(ride.id)
  const incorrect = await prisma.earningEntry.create({ data: { driverId: f.driver.id, rideId: ride.id, type: 'RIDE_EARNING', amountMinor: config.payoutMinimumMinor, status: 'AVAILABLE', metadata: { original: 'audit evidence' }, availableAt: f.end } })
  const method = await prisma.payoutMethod.create({ data: { driverId: f.driver.id, type: 'UPI', verified: true, maskedValue: 'synthetic', secretRef: 'fixture' } })
  const duty = await prisma.dutySession.create({ data: { driverId: f.driver.id, startedAt: f.start, endedAt: f.end, status: 'ENDED' } })
  await prisma.rideEvent.create({ data: { rideId: ride.id, eventId: randomUUID(), provider: 'OORO_NATIVE', eventType: 'RIDE_CANCELLED', occurredAt: f.end, confidence: 1 } })
  const beforeReconciliation = await prisma.$transaction(tx => driverBalance(tx, f.driver.id))
  assert.equal(beforeReconciliation.availableBalanceMinor, 0n, 'cancelled ride money is unavailable before a reconciliation job runs')
  assert.equal(beforeReconciliation.heldForReconciliationMinor, config.payoutMinimumMinor)
  await assert.rejects(
    prisma.$transaction(tx => requestPayout(tx, f.driver.id, { payoutMethodId: method.id, amountMinor: config.payoutMinimumMinor, idempotencyKey: randomUUID() })),
    (error: unknown) => error instanceof Error && 'code' in error && error.code === 'INVALID_PAYOUT_AMOUNT',
  )
  const beforeDelivery = await playTotals(prisma, { campaignId: f.campaign.id, completed: true, status: 'VALID' })
  await prisma.$transaction(tx => accrueRide(tx, ride.id))
  await prisma.$transaction(tx => accrueDuty(tx, duty.id))
  await prisma.$transaction(tx => accrueRide(tx, ride.id))
  assert.deepEqual(await prisma.earningEntry.findUniqueOrThrow({ where: { id: incorrect.id } }), incorrect)
  assert.deepEqual(await playTotals(prisma, { campaignId: f.campaign.id, completed: true, status: 'VALID' }), beforeDelivery)
  assert.equal(beforeDelivery.plays, 1)
  const entries = await prisma.earningEntry.findMany({ where: { driverId: f.driver.id } })
  assert.equal(entries.length, 2)
  assert.equal(entries.find(entry => entry.dutySessionId === duty.id)?.amountMinor, 700n)
  const flags = await prisma.auditLog.findMany({ where: { action: 'EARNING_RECONCILIATION_REQUIRED', entityId: incorrect.id } })
  assert.equal(flags.length, 1)
  const scan = await prisma.$transaction(tx => scanCancelledEarnings(tx, f.driver.id, { userId: f.user.id, role: 'FINANCE' }))
  assert.equal(scan.flagged, 0)
  assert.equal(scan.financialRecordsChanged, 0)
})

test('commercial policy: cancellation hold blocks a previously requested payout from entering processing', { skip: !enabled }, async () => {
  const f = await fixture(), ride = await f.ride()
  const earning = await prisma.earningEntry.create({ data: { driverId: f.driver.id, rideId: ride.id, type: 'RIDE_EARNING', amountMinor: config.payoutMinimumMinor, status: 'AVAILABLE' } })
  const methodReviewer = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } })
  const payoutReviewer = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } })
  const processor = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } })
  const method = await prisma.payoutMethod.create({ data: { driverId: f.driver.id, type: 'UPI', verified: true, status: 'VERIFIED', reviewedBy: methodReviewer.id, maskedValue: 'synthetic', secretRef: 'fixture' } })
  const payout = await prisma.$transaction(tx => requestPayout(tx, f.driver.id, { payoutMethodId: method.id, amountMinor: config.payoutMinimumMinor, idempotencyKey: randomUUID() }))
  await prisma.$transaction(tx => movePayout(tx, payout.id, { to: 'UNDER_REVIEW' }, { userId: payoutReviewer.id, role: 'FINANCE' }))
  await prisma.rideEvent.create({ data: { rideId: ride.id, eventId: randomUUID(), provider: 'OORO_NATIVE', eventType: 'RIDE_CANCELLED', occurredAt: f.end, confidence: 1 } })

  await assert.rejects(
    prisma.$transaction(tx => movePayout(tx, payout.id, { to: 'PROCESSING' }, { userId: processor.id, role: 'FINANCE' })),
    (error: unknown) => error instanceof Error && 'code' in error && error.code === 'PAYOUT_RECONCILIATION_HOLD',
  )
  assert.equal((await prisma.payout.findUniqueOrThrow({ where: { id: payout.id } })).status, 'UNDER_REVIEW')
  assert.deepEqual(await prisma.earningEntry.findUniqueOrThrow({ where: { id: earning.id } }), earning)
})

test('commercial policy: concurrent cancellation serializes before payout processing', { skip: !enabled }, async () => {
  const f = await fixture(), ride = await f.ride()
  await prisma.earningEntry.create({ data: { driverId: f.driver.id, rideId: ride.id, type: 'RIDE_EARNING', amountMinor: config.payoutMinimumMinor, status: 'AVAILABLE' } })
  const methodReviewer = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } })
  const payoutReviewer = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } })
  const processor = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } })
  const method = await prisma.payoutMethod.create({ data: { driverId: f.driver.id, type: 'UPI', verified: true, status: 'VERIFIED', reviewedBy: methodReviewer.id, maskedValue: 'synthetic', secretRef: 'fixture' } })
  const payout = await prisma.$transaction(tx => requestPayout(tx, f.driver.id, { payoutMethodId: method.id, amountMinor: config.payoutMinimumMinor, idempotencyKey: randomUUID() }))
  await prisma.$transaction(tx => movePayout(tx, payout.id, { to: 'UNDER_REVIEW' }, { userId: payoutReviewer.id, role: 'FINANCE' }))

  let acquired!: () => void
  const hasLock = new Promise<void>(resolve => { acquired = resolve })
  let release!: () => void
  const holdLock = new Promise<void>(resolve => { release = resolve })
  const cancellation = prisma.$transaction(async tx => {
    await lockDriver(tx, f.driver.id)
    await tx.ride.update({ where: { id: ride.id }, data: { state: 'CANCELLED' } })
    await tx.rideEvent.create({ data: { rideId: ride.id, eventId: randomUUID(), provider: 'OORO_NATIVE', eventType: 'RIDE_CANCELLED', occurredAt: f.end, confidence: 1 } })
    acquired()
    await holdLock
  })
  await hasLock
  let processingFinished = false
  const processing = prisma.$transaction(tx => movePayout(tx, payout.id, { to: 'PROCESSING' }, { userId: processor.id, role: 'FINANCE' }))
    .finally(() => { processingFinished = true })
  try {
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.equal(processingFinished, false, 'payout transition must wait for the cancellation transaction lock')
  } finally {
    release()
  }
  await cancellation
  await assert.rejects(processing, (error: unknown) => error instanceof Error && 'code' in error && error.code === 'PAYOUT_RECONCILIATION_HOLD')
  assert.equal((await prisma.payout.findUniqueOrThrow({ where: { id: payout.id } })).status, 'UNDER_REVIEW')
})

test('commercial policy: unknown historical coverage blocks overlapping new ad compensation without modifying history', { skip: !enabled }, async () => {
  const f = await fixture(), oldRide = await f.ride(), current = await f.ride()
  const old = await prisma.earningEntry.create({ data: { driverId: f.driver.id, rideId: oldRide.id, type: 'AD_INCENTIVE', amountMinor: 100n, status: 'AVAILABLE', metadata: { minutes: 1 } } })
  await f.proof(current.id)
  await prisma.$transaction(tx => accrueRide(tx, current.id))
  assert.deepEqual(await prisma.earningEntry.findUniqueOrThrow({ where: { id: old.id } }), old)
  assert.equal(await prisma.earningEntry.count({ where: { rideId: current.id } }), 0)
  assert.equal(await prisma.auditLog.count({ where: { action: 'EARNING_RECONCILIATION_REQUIRED', entityId: old.id } }), 1)
})
