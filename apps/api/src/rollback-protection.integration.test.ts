import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { reconcileRollback } from './domain/rollback-reconcile.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

/** Writes exactly what the earlier releases write. */
async function legacyRide(driverId: string) {
  const ride = await prisma.ride.create({ data: { driverId, provider: 'OORO_NATIVE', source: 'SYNTHETIC', state: 'COMPLETED', completedAt: new Date() } })
  const pay = () => prisma.earningEntry.create({ data: { driverId, rideId: ride.id, type: 'AD_EARNING', amountMinor: 1100n, status: 'PENDING', metadata: { validSeconds: 180 } } })
  return { ride, pay }
}
const driverRecord = () => prisma.driver.create({ data: { user: { create: { role: 'DRIVER', accountStatus: 'ACTIVE' } } } })

test('an earlier release records that a ride earned, but no amount, and cannot start a payout', { skip: !enabled }, async () => {
  const driver = await driverRecord(), { pay } = await legacyRide(driver.id)
  const entry = await pay()
  await pay() // the earlier release repeats on a repeated event
  assert.deepEqual([entry.type, entry.status, entry.amountMinor, (entry.metadata as { legacyAmountMinor: number }).legacyAmountMinor], ['LEGACY_HELD', 'HELD', 0n, 1100])
  const method = await prisma.payoutMethod.create({ data: { driverId: driver.id, type: 'UPI', maskedValue: 'x', secretRef: 'x', verified: true } })
  await assert.rejects(prisma.payout.create({ data: { driverId: driver.id, payoutMethodId: method.id, amountMinor: 100n, idempotencyKey: randomUUID(), status: 'PROCESSING' } }), /suspended/)
})

test('after rolling forward, held rides await Finance reconciliation and uncovered plays are withdrawn', { skip: !enabled }, async () => {
  const since = new Date(), user = await prisma.user.create({ data: { role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const driver = await driverRecord(), { ride, pay } = await legacyRide(driver.id)
  const plan = await prisma.compensationPlan.create({ data: { name: 'Synthetic rollback', createdBy: user.id, approvedBy: user.id, approvedAt: new Date(), rules: { basePaise: 500, baseBasis: 'RIDE', minDutyMinutes: 0, maxBasePerDay: 1, ridePaise: 0, adPerMinutePaise: 0, compensateCachedPlays: false } } })
  await prisma.driverCompensation.create({ data: { driverId: driver.id, planId: plan.id, effectiveFrom: new Date(Date.now() - 86_400_000), createdBy: user.id, approvedBy: user.id, approvedAt: new Date() } })
  const held = await pay()
  const display = await prisma.display.create({ data: { deviceId: `rb-${randomUUID()}`, name: 'Synthetic' } })
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic rollback ${randomUUID()}` } })
  const proof = await prisma.proofOfPlay.create({ data: { proofId: randomUUID(), rideId: ride.id, displayId: display.id, campaignId: campaign.id, playbackStartedAt: new Date(), expectedDuration: 10, actualDuration: 10, playbackCompleted: true, status: 'VALID' } })

  // The earlier release stops advancing a ride once it starts verifying it.
  const stuck = await prisma.ride.create({ data: { driverId: driver.id, provider: 'OORO_NATIVE', source: 'SYNTHETIC', state: 'VERIFYING' } })
  // Begun before the rollback and never finished by the earlier release.
  const older = await prisma.ride.create({ data: { driverId: driver.id, provider: 'OORO_NATIVE', source: 'SYNTHETIC', state: 'VERIFYING', createdAt: new Date(since.getTime() - 60_000) } })
  const preview = await reconcileRollback(prisma, since, false)
  assert.ok(preview.unfinishedRides.includes(older.id))
  assert.ok(preview.unfinishedRides.includes(stuck.id) && !preview.unfinishedRides.includes(ride.id))
  assert.ok(preview.heldRides >= 1 && preview.uncoveredProofs >= 1)
  assert.equal((await prisma.earningEntry.findUniqueOrThrow({ where: { id: held.id } })).status, 'HELD', 'a preview changes nothing')
  await reconcileRollback(prisma, since, true)
  await reconcileRollback(prisma, since, true)
  const entries = await prisma.earningEntry.findMany({ where: { driverId: driver.id }, orderBy: { type: 'asc' } })
  assert.deepEqual(entries.map(item => [item.type, item.status, item.amountMinor]), [['LEGACY_HELD', 'HELD', 0n]])
  assert.equal(await prisma.auditLog.count({ where: { action: 'ROLLBACK_EARNING_RECONCILIATION_REQUIRED', entityId: ride.id } }), 1, 'repeated reconciliation flags history once without replacing it')
  assert.deepEqual((await prisma.earningEntry.findUniqueOrThrow({ where: { id: held.id } })).metadata, held.metadata)
  const judged = await prisma.proofOfPlay.findUniqueOrThrow({ where: { id: proof.id } })
  assert.deepEqual([judged.status, judged.invalidReason], ['REJECTED', 'NOT_AUTHORIZED_AT_PLAYBACK'])
})
