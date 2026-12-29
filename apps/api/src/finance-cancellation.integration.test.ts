import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { moveEarning } from './domain/money-workflow.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('real ledger refuses cancellation compensation while preserving delivery and independent duty earnings', { skip: !enabled }, async () => {
  const driver = await prisma.driver.create({ data: { user: { create: { role: 'DRIVER', accountStatus: 'ACTIVE' } } } })
  const actor = { userId: (await prisma.user.create({ data: { role: 'FINANCE' } })).id, role: 'FINANCE' }
  const display = await prisma.display.create({ data: { deviceId: `cancel-review-${randomUUID()}`, name: 'Synthetic' } })
  const campaign = await prisma.campaign.create({ data: { name: `cancel-review-${randomUUID()}` } })
  for (const state of ['CANCELLED', 'COMPLETED']) {
    const ride = await prisma.ride.create({ data: { driverId: driver.id, provider: 'OORO_NATIVE', source: 'SYNTHETIC', state, completedAt: new Date() } })
    await prisma.rideEvent.create({ data: { eventId: randomUUID(), rideId: ride.id, provider: 'OORO_NATIVE', eventType: 'RIDE_CANCELLED', occurredAt: new Date(), confidence: 1 } })
    const proof = await prisma.proofOfPlay.create({ data: { proofId: randomUUID(), rideId: ride.id, displayId: display.id, campaignId: campaign.id, playbackStartedAt: new Date(), expectedDuration: 60, actualDuration: 60, playbackCompleted: true, timingVerified: true, status: 'VALID' } })
    for (const step of ['verify', 'release'] as const) {
      const entry = await prisma.earningEntry.create({ data: { driverId: driver.id, rideId: ride.id, type: 'RIDE_EARNING', amountMinor: 700n, status: step === 'verify' ? 'PENDING' : 'VERIFIED', metadata: { retained: true } } })
      await assert.rejects(prisma.$transaction(tx => moveEarning(tx, entry.id, step, actor)), { code: 'RIDE_NOT_VERIFIED' })
      assert.deepEqual(await prisma.earningEntry.findUniqueOrThrow({ where: { id: entry.id } }), entry)
      assert.equal(await prisma.auditLog.count({ where: { entityType: 'EarningEntry', entityId: entry.id } }), 0)
    }
    assert.deepEqual(await prisma.proofOfPlay.findUniqueOrThrow({ where: { id: proof.id } }), proof, 'valid advertising evidence is untouched by compensation rejection')
  }
  const duty = await prisma.dutySession.create({ data: { driverId: driver.id, status: 'ENDED', startedAt: new Date(Date.now() - 3_600_000), endedAt: new Date() } })
  const entry = await prisma.earningEntry.create({ data: { driverId: driver.id, dutySessionId: duty.id, type: 'BASE_COMPENSATION', amountMinor: 30000n, status: 'PENDING' } })
  await prisma.$transaction(tx => moveEarning(tx, entry.id, 'verify', actor))
  const releaser = { userId: (await prisma.user.create({ data: { role: 'FINANCE' } })).id, role: 'FINANCE' }
  await prisma.$transaction(tx => moveEarning(tx, entry.id, 'release', releaser))
  const result = await prisma.earningEntry.findUniqueOrThrow({ where: { id: entry.id } })
  assert.equal(result.status, 'AVAILABLE')
  assert.equal(result.amountMinor, 30000n)
})
