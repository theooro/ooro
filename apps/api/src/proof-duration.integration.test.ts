import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret } from './http.js'
import { accrueRide } from './domain/compensation.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /@127\.0\.0\.1:\d+\/ooro_test/.test(process.env.DATABASE_URL ?? '')

test('real proof ingress rejects duration inflation and preserves valid delivery before cancellation', { skip: !enabled }, async t => {
  t.after(async () => { await app.close(); await prisma.$disconnect() })
  const token = randomUUID()
  const driver = await prisma.driver.create({ data: { user: { create: { role: 'DRIVER', accountStatus: 'ACTIVE' } } } })
  const display = await prisma.display.create({ data: { name: 'Synthetic duration screen', deviceId: randomUUID(), deviceTokenHash: hashSecret(token) } })
  const campaign = await prisma.campaign.create({ data: { name: 'Synthetic duration campaign', status: 'ACTIVE', commercialFundingStatus: 'INTERNAL_TEST' } })
  const creative = await prisma.creative.create({ data: { name: 'Synthetic minute', campaignId: campaign.id, type: 'IMAGE', durationSeconds: 60, status: 'APPROVED' } })
  await prisma.displayCampaignAssignment.create({ data: { displayId: display.id, campaignId: campaign.id } })
  await prisma.$executeRaw`UPDATE "DeliveryAuthorization" SET "validFrom" = now() AT TIME ZONE 'UTC' - interval '1 day' WHERE "campaignId" = ${campaign.id}::uuid`
  const end = new Date(Date.now() - 60_000), start = new Date(+end - 60_000)
  const ride = await prisma.ride.create({ data: { driverId: driver.id, displayId: display.id, provider: 'OORO_NATIVE', source: 'SYNTHETIC', state: 'COMPLETED', startedAt: new Date(+start - 60_000), completedAt: new Date() } })
  const event = (seconds: number) => ({ eventId: randomUUID(), rideId: ride.id, campaignId: campaign.id, creativeId: creative.id, startedAt: start.toISOString(), endedAt: new Date(+start + seconds * 1000).toISOString(), expectedDuration: 60, actualDuration: 60, playbackCompleted: true, timingVerified: true })
  const upload = (events: object[]) => app.inject({ method: 'POST', url: '/api/device/proof-of-play', headers: { authorization: `Bearer ${token}` }, payload: { events } })
  const inflated = event(1), reversed = event(-1), valid = event(60)
  const lone = await upload([inflated])
  assert.equal(lone.statusCode, 422, lone.body)
  assert.equal(lone.json().error.code, 'PROOF_DURATION_INVALID')
  const mixed = await upload([inflated, reversed, valid])
  assert.equal(mixed.statusCode, 200, mixed.body)
  assert.deepEqual(mixed.json().data.acceptedEventIds, [valid.eventId])
  assert.deepEqual(mixed.json().data.rejected, [inflated, reversed].map(item => ({ eventId: item.eventId, code: 'PROOF_DURATION_INVALID' })))
  assert.equal(await prisma.proofOfPlay.count({ where: { displayId: display.id } }), 1)
  assert.equal(await prisma.playbackEvent.count({ where: { displayId: display.id, eventType: 'CREATIVE_COMPLETED' } }), 1)
  await prisma.rideEvent.create({ data: { rideId: ride.id, eventId: randomUUID(), eventType: 'RIDE_CANCELLED', provider: 'OORO_NATIVE', confidence: 1, occurredAt: new Date() } })
  await prisma.$transaction(tx => accrueRide(tx, ride.id))
  assert.equal(await prisma.earningEntry.count({ where: { rideId: ride.id } }), 0)
  assert.equal((await prisma.proofOfPlay.findUniqueOrThrow({ where: { proofId: valid.eventId } })).status, 'VALID')
  assert.equal(await prisma.playbackEvent.count({ where: { displayId: display.id, eventType: 'CREATIVE_COMPLETED' } }), 1)
})
