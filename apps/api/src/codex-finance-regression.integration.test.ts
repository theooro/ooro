import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { app } from './server.js'
import { hashSecret, issueTokens } from './http.js'
import { accrueRide } from './domain/compensation.js'
import { moveEarning } from './domain/money-workflow.js'
import { CONSENT_DOCUMENTS } from './domain/consent-documents.js'
import { consentHash } from './domain/driver-consent.js'

// Independent review fixtures; refuse every database except this review's disposable loopback DB.
const enabled = process.env.OORO_CODEX_FINANCE_TESTS === 'true' && /^postgresql:\/\/[^@]+@127\.0\.0\.1:56483\/codex_finance_ooro_test(?:\?|$)/.test(process.env.DATABASE_URL ?? '')
after(async () => { if (enabled) { await app.close(); await prisma.$disconnect() } })
const run = (id: string) => prisma.$transaction(tx => accrueRide(tx, id))
async function fixture(cap = 1) {
  const user = await prisma.user.create({ data: { role: 'DRIVER', accountStatus: 'ACTIVE' } })
  const driver = await prisma.driver.create({ data: { userId: user.id } })
  const plan = await prisma.compensationPlan.create({ data: { name: 'Independent synthetic plan', createdBy: user.id, approvedBy: user.id, approvedAt: new Date(), rules: { basePaise: 700, baseBasis: 'RIDE', minDutyMinutes: 0, maxBasePerDay: cap, ridePaise: 0, adPerMinutePaise: 100, compensateCachedPlays: true } } })
  await prisma.driverCompensation.create({ data: { driverId: driver.id, planId: plan.id, createdBy: user.id, approvedBy: user.id, approvedAt: new Date(), effectiveFrom: new Date('2026-12-01T00:00:00Z') } })
  const token = randomUUID()
  const display = await prisma.display.create({ data: { name: 'Independent synthetic display', deviceId: randomUUID(), deviceTokenHash: hashSecret(token) } })
  const campaign = await prisma.campaign.create({ data: { name: 'Independent synthetic campaign', status: 'ACTIVE', commercialFundingStatus: 'INTERNAL_TEST' } })
  const creative = await prisma.creative.create({ data: { name: 'Synthetic minute', campaignId: campaign.id, type: 'IMAGE', durationSeconds: 60, status: 'APPROVED' } })
  await prisma.displayCampaignAssignment.create({ data: { displayId: display.id, campaignId: campaign.id } })
  await prisma.$executeRaw`UPDATE "DeliveryAuthorization" SET "validFrom" = now() AT TIME ZONE 'UTC' - interval '1 day' WHERE "campaignId" = ${campaign.id}::uuid`
  const ride = (at = new Date(), state = 'COMPLETED') => prisma.ride.create({ data: { driverId: driver.id, displayId: display.id, provider: 'OORO_NATIVE', source: 'SYNTHETIC', state, verificationStatus: 'VERIFIED', startedAt: new Date(+at - 600_000), completedAt: at } })
  const earnings = () => prisma.earningEntry.findMany({ where: { driverId: driver.id } })
  return { user, driver, display, campaign, creative, token, ride, earnings }
}

test('independent: cap is atomic within an IST day and resets precisely at IST midnight', { skip: !enabled }, async () => {
  const f = await fixture()
  const before = new Date('2026-12-28T18:29:59.999Z'), after = new Date('2026-12-28T18:30:00.000Z')
  const rides = await Promise.all([f.ride(before), f.ride(before), f.ride(after), f.ride(after)])
  await Promise.all(rides.map(r => run(r.id)))
  await Promise.all(rides.map(r => run(r.id)))
  assert.deepEqual((await f.earnings()).map(e => e.amountMinor), [700n, 700n])
})

test('independent: cancelled historical ride cannot accrue even if old state says COMPLETED', { skip: !enabled }, async () => {
  const f = await fixture(), ride = await f.ride()
  await prisma.rideEvent.create({ data: { rideId: ride.id, eventId: randomUUID(), eventType: 'RIDE_CANCELLED', provider: 'OORO_NATIVE', confidence: 1, occurredAt: ride.completedAt! } })
  await run(ride.id)
  assert.deepEqual(await f.earnings(), [])
})

test('independent: native cancellation closes active candidate and a later completion cannot pay it', { skip: !enabled }, async () => {
  const f = await fixture(), ride = await f.ride(new Date(), 'ACTIVE_VERIFIED')
  const vehicle = await prisma.vehicle.create({ data: { driverId: f.driver.id, type: 'AUTO', registrationNumber: `FIN-${randomUUID()}`, manufacturer: 'Synthetic', model: 'Test', status: 'ACTIVE' } })
  const access = await prisma.driverAccess.create({ data: { driverId: f.driver.id, vehicleId: vehicle.id, displayId: f.display.id } })
  const shift = await prisma.driverShift.create({ data: { accessId: access.id, driverId: f.driver.id, vehicleId: vehicle.id, displayId: f.display.id, startedAt: new Date(Date.now() - 60_000) } })
  const duty = await prisma.dutySession.create({ data: { driverId: f.driver.id, status: 'ACTIVE', startedAt: new Date(Date.now() - 60_000) } })
  const candidate = await prisma.rideCandidate.create({ data: { driverId: f.driver.id, vehicleId: vehicle.id, displayId: f.display.id, provider: 'OORO_NATIVE', source: 'SYNTHETIC', state: 'CONVERTED', lastEventAt: new Date() } })
  await prisma.ride.update({ where: { id: ride.id }, data: { candidateId: candidate.id, vehicleId: vehicle.id, shiftId: shift.id, completedAt: null } })
  const purpose = 'DATA_PROCESSING'
  await prisma.driverConsentEvent.create({ data: { driverId: f.driver.id, purpose, action: 'GRANTED', version: CONSENT_DOCUMENTS[purpose].version, locale: 'en', contentHash: consentHash(purpose, 'en'), source: 'DRIVER_APP' } })
  const bearer = (await issueTokens(f.user.id, 'DRIVER', f.driver.id)).accessToken
  for (const eventType of ['RIDE_CANCELLED', 'RIDE_CANCELLED', 'RIDE_COMPLETED']) {
    const reply = await app.inject({ method: 'POST', url: '/api/mobility/events', headers: { authorization: `Bearer ${bearer}`, 'x-ooro-event-ownership': 'snapshot-v1' }, payload: { events: [{ eventId: randomUUID(), provider: 'OORO_NATIVE', eventType, dutySessionId: duty.id, assignmentEpoch: shift.id }] } })
    assert.equal(reply.statusCode, 200, reply.body)
    assert.equal(reply.json().data[0].rejected, undefined, reply.body)
  }
  await run(ride.id)
  const closed = await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } })
  assert.equal(closed.state, 'CANCELLED')
  assert.ok(closed.completedAt)
  assert.deepEqual(await f.earnings(), [])
})

test('independent: contradictory one-second proof cannot earn a full minute', { skip: !enabled }, async () => {
  const f = await fixture(), ride = await f.ride(), proofId = randomUUID()
  const startedAt = new Date(+ride.completedAt! - 120_000)
  const response = await app.inject({ method: 'POST', url: '/api/device/proof-of-play', headers: { authorization: `Bearer ${f.token}` }, payload: { events: [{ eventId: proofId, rideId: ride.id, campaignId: f.campaign.id, creativeId: f.creative.id, startedAt: startedAt.toISOString(), endedAt: new Date(+startedAt + 1000).toISOString(), expectedDuration: 60, actualDuration: 60, playbackCompleted: true, timingVerified: true }] } })
  assert.equal(response.statusCode, 422, response.body)
  assert.equal(response.json().error.code, 'PROOF_DURATION_INVALID')
  await run(ride.id)
  assert.equal((await f.earnings()).filter(e => e.type === 'AD_INCENTIVE').reduce((n, e) => n + e.amountMinor, 0n), 0n, 'one second of elapsed playback must not pay one minute')
})

test('independent: historical cancellation blocks release of an old pending earning', { skip: !enabled }, async () => {
  const f = await fixture(), ride = await f.ride()
  await prisma.rideEvent.create({ data: { rideId: ride.id, eventId: randomUUID(), eventType: 'RIDE_CANCELLED', provider: 'OORO_NATIVE', confidence: 1, occurredAt: ride.completedAt! } })
  const entry = await prisma.earningEntry.create({ data: { driverId: f.driver.id, rideId: ride.id, type: 'BASE_COMPENSATION', amountMinor: 700n, status: 'PENDING' } })
  const actor = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } })
  await assert.rejects(prisma.$transaction(tx => moveEarning(tx, entry.id, 'verify', { userId: actor.id, role: 'FINANCE' })), /ride|cancel/i)
})

test('independent: a pending advertising incentive cannot verify against an incomplete untimed proof', { skip: !enabled }, async () => {
  const f = await fixture(), ride = await f.ride()
  await prisma.proofOfPlay.create({ data: { proofId: randomUUID(), rideId: ride.id, displayId: f.display.id, campaignId: f.campaign.id, creativeId: f.creative.id, playbackStartedAt: ride.startedAt!, expectedDuration: 60, actualDuration: 60, playbackCompleted: false, timingVerified: false, status: 'VALID' } })
  const entry = await prisma.earningEntry.create({ data: { driverId: f.driver.id, rideId: ride.id, type: 'AD_INCENTIVE', amountMinor: 100n, status: 'PENDING' } })
  const actor = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } })
  await assert.rejects(prisma.$transaction(tx => moveEarning(tx, entry.id, 'verify', { userId: actor.id, role: 'FINANCE' })), /playback|proof/i)
})

test('independent: rejected, incomplete, unverified-time and mismatched-creative proofs pay no incentive', { skip: !enabled }, async () => {
  const f = await fixture(), ride = await f.ride()
  const otherCampaign = await prisma.campaign.create({ data: { name: 'Independent unrelated campaign' } })
  const otherCreative = await prisma.creative.create({ data: { campaignId: otherCampaign.id, name: 'Other', type: 'IMAGE', durationSeconds: 60 } })
  const variants = [
    { status: 'REJECTED', invalidReason: 'AUTHORIZATION_EXPIRED' },
    { status: 'FAILED', playbackCompleted: false },
    { status: 'UNVERIFIED_TIME', timingVerified: false },
    { creativeId: otherCreative.id },
  ]
  for (const [index, variant] of variants.entries()) await prisma.proofOfPlay.create({ data: { proofId: randomUUID(), rideId: ride.id, displayId: f.display.id, campaignId: f.campaign.id, creativeId: f.creative.id, playbackStartedAt: new Date(+ride.startedAt! + index * 60_000), expectedDuration: 60, actualDuration: 60, playbackCompleted: true, timingVerified: true, status: 'VALID', ...variant } })
  await run(ride.id)
  assert.deepEqual((await f.earnings()).map(e => e.type), ['BASE_COMPENSATION'])
})

test('independent: exact duplicate accrual and overlapping proofs earn one covered minute', { skip: !enabled }, async () => {
  const f = await fixture(), ride = await f.ride()
  for (let index = 0; index < 20; index++) await prisma.proofOfPlay.create({ data: { proofId: randomUUID(), rideId: ride.id, displayId: f.display.id, campaignId: f.campaign.id, creativeId: f.creative.id, playbackStartedAt: ride.startedAt!, playbackEndedAt: new Date(+ride.startedAt! + 60_000), expectedDuration: 60, actualDuration: 60, playbackCompleted: true, timingVerified: true, status: 'VALID' } })
  await Promise.all(Array.from({ length: 6 }, () => run(ride.id)))
  const entries = await f.earnings()
  assert.equal(entries.filter(e => e.type === 'AD_INCENTIVE').length, 1)
  assert.equal(entries.find(e => e.type === 'AD_INCENTIVE')?.amountMinor, 100n)
  assert.equal(entries.filter(e => e.type === 'BASE_COMPENSATION').length, 1)
})

test('independent: same screen time attributed to overlapping rides cannot earn twice', { skip: !enabled }, async () => {
  const f = await fixture(), at = new Date(), rides = [await f.ride(at), await f.ride(at)]
  for (const ride of rides) await prisma.proofOfPlay.create({ data: { proofId: randomUUID(), rideId: ride.id, displayId: f.display.id, campaignId: f.campaign.id, creativeId: f.creative.id, playbackStartedAt: ride.startedAt!, playbackEndedAt: new Date(+ride.startedAt! + 60_000), expectedDuration: 60, actualDuration: 60, playbackCompleted: true, timingVerified: true, status: 'VALID' } })
  await Promise.all(rides.map(r => run(r.id)))
  assert.equal((await f.earnings()).filter(e => e.type === 'AD_INCENTIVE').reduce((sum, e) => sum + e.amountMinor, 0n), 100n)
})
