import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'
import { CONSENT_DOCUMENTS, CONSENT_PURPOSES } from './domain/consent-documents.js'
import { consentHash } from './domain/driver-consent.js'
import { accrueDuty, accrueRide } from './domain/compensation.js'
import { playTotals, playsBy } from './domain/proof-totals.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

/** A driver on duty with a vehicle and an online screen running one campaign. */
async function rideFixture() {
  const token = randomUUID()
  const user = await prisma.user.create({ data: { role: 'DRIVER', accountStatus: 'ACTIVE', driver: { create: { onboardingStatus: 'APPROVED' } } }, include: { driver: true } })
  const driverId = user.driver!.id
  const vehicle = await prisma.vehicle.create({ data: { driverId, type: 'AUTO', registrationNumber: token, manufacturer: 'Synthetic', model: 'Synthetic' } })
  const display = await prisma.display.create({ data: { deviceId: `ride-${token}`, name: 'Synthetic ride screen', deviceTokenHash: hashSecret(token), vehicleId: vehicle.id } })
  await prisma.displayHeartbeat.create({ data: { displayId: display.id, occurredAt: new Date() } })
  await prisma.driverConsentEvent.createMany({ data: CONSENT_PURPOSES.map(purpose => ({ driverId, purpose, action: 'GRANTED', version: CONSENT_DOCUMENTS[purpose].version, locale: 'en', contentHash: consentHash(purpose, 'en'), source: 'DRIVER_APP' })) })
  await prisma.dutySession.create({ data: { driverId, status: 'ACTIVE', startedAt: new Date() } })
  const plan = await prisma.compensationPlan.create({ data: { name: `Synthetic ${token}`, createdBy: user.id, approvedBy: user.id, approvedAt: new Date(), rules: { basePaise: 800, baseBasis: 'RIDE', minDutyMinutes: 0, maxBasePerDay: 1, ridePaise: 0, adPerMinutePaise: 100, compensateCachedPlays: false } } })
  await prisma.driverCompensation.create({ data: { driverId, planId: plan.id, effectiveFrom: new Date(Date.now() - 86_400_000), createdBy: user.id, approvedBy: user.id, approvedAt: new Date() } })
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic earnings ${token}`, status: 'ACTIVE', commercialFundingStatus: 'INTERNAL_TEST' } })
  const creative = await prisma.creative.create({ data: { campaignId: campaign.id, name: 'main', type: 'IMAGE', status: 'APPROVED', durationSeconds: 60 } })
  await prisma.displayCampaignAssignment.create({ data: { campaignId: campaign.id, displayId: display.id } })
  await prisma.$executeRaw`UPDATE "DeliveryAuthorization" SET "validFrom" = "validFrom" - interval '1 hour' WHERE "campaignId" = ${campaign.id}::uuid AND "validFrom" > now() at time zone 'utc' - interval '30 minutes'`
  const bearer = (await issueTokens(user.id, 'DRIVER', driverId)).accessToken
  const send = (eventType: string, eventId = randomUUID()) => app.inject({ method: 'POST', url: '/api/mobility/events', headers: { authorization: `Bearer ${bearer}` }, payload: { events: [{ eventId, provider: 'OORO_NATIVE', eventType }] } })
  const start = async () => {
    for (const eventType of ['RIDE_ACCEPTED', 'PASSENGER_PICKED_UP']) assert.equal((await send(eventType)).statusCode, 200)
    const ride = await prisma.ride.findFirstOrThrow({ where: { driverId }, orderBy: { createdAt: 'desc' } })
    await prisma.rideLocation.create({ data: { rideId: ride.id, occurredAt: new Date(), latitude: 12.9, longitude: 77.5, accuracy: 5 } })
    const active = await send('RIDE_ACTIVE')
    assert.equal(active.statusCode, 200, active.body)
    // Long enough a ride to hold the plays each test reports.
    await prisma.ride.update({ where: { id: ride.id }, data: { startedAt: new Date(Date.now() - 600_000) } })
    return ride.id
  }
  let slot = 0
  const proof = (rideId: string, seconds: number, extra: Record<string, unknown> = {}) => ({ eventId: randomUUID(), rideId, campaignId: campaign.id, creativeId: creative.id, slot: 'MAIN', startedAt: new Date(Date.now() - ++slot * 90_000).toISOString(), endedAt: new Date(Date.now() - slot * 90_000 + 60_000).toISOString(), expectedDuration: 60, actualDuration: seconds, playbackCompleted: true, ...extra })
  const upload = (events: object[]) => app.inject({ method: 'POST', url: '/api/device/proof-of-play', headers: { authorization: `Bearer ${token}` }, payload: { events } })
  const earnings = () => prisma.earningEntry.findMany({ where: { driverId }, orderBy: { type: 'asc' } })
  return { driverId, campaignId: campaign.id, displayId: display.id, start, send, proof, upload, earnings }
}

test('a completed ride earns once, however often completion is reported', { skip: !enabled }, async () => {
  const fixture = await rideFixture()
  const rideId = await fixture.start()
  assert.equal((await prisma.ride.findUniqueOrThrow({ where: { id: rideId } })).state, 'ACTIVE_VERIFIED')
  const events = [fixture.proof(rideId, 60), fixture.proof(rideId, 60), fixture.proof(rideId, 60)]
  for (const attempt of [1, 2]) assert.equal((await fixture.upload(events)).statusCode, 200, `attempt ${attempt}`)
  const completion = randomUUID()
  const replies = await Promise.all([fixture.send('RIDE_COMPLETED', completion), fixture.send('RIDE_COMPLETED', completion), ...Array.from({ length: 6 }, () => fixture.send('RIDE_COMPLETED'))])
  for (const reply of replies) assert.equal(reply.statusCode, 200, reply.body)
  // 800 paise for the ride and 100 for each of the three verified minutes.
  assert.deepEqual((await fixture.earnings()).map(entry => [entry.type, entry.amountMinor, entry.status]), [['AD_INCENTIVE', 300n, 'PENDING'], ['BASE_COMPENSATION', 800n, 'PENDING']])
  assert.equal((await prisma.ride.findUniqueOrThrow({ where: { id: rideId } })).state, 'COMPLETED')
})

test('playback earns no more than the creative lasts, and only for a named campaign', { skip: !enabled }, async () => {
  const fixture = await rideFixture()
  const rideId = await fixture.start()
  const unnamed = fixture.proof(rideId, 60, { campaignId: undefined, creativeId: undefined })
  assert.equal((await fixture.upload([fixture.proof(rideId, 2_000_000_000, { expectedDuration: 1 }), fixture.proof(rideId, 60), unnamed])).statusCode, 200)
  await fixture.send('RIDE_COMPLETED')
  assert.deepEqual((await fixture.earnings()).map(entry => entry.amountMinor), [200n, 800n])
})

test('finance can verify and release the earning of a real completed ride', { skip: !enabled }, async () => {
  const fixture = await rideFixture()
  const rideId = await fixture.start()
  await fixture.upload([fixture.proof(rideId, 60)])
  await fixture.send('RIDE_COMPLETED')
  const entry = (await fixture.earnings()).find(item => item.type === 'BASE_COMPENSATION')
  const staff = async () => { const user = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } }); return (await issueTokens(user.id, 'FINANCE', undefined, { mfaVerifiedAt: new Date() })).accessToken }
  const bearers = { verify: await staff(), release: await staff() }
  for (const [step, status] of [['verify', 'VERIFIED'], ['release', 'AVAILABLE']] as const) {
    const response = await app.inject({ method: 'POST', url: `/api/admin/earnings/${entry!.id}/${step}`, headers: { authorization: `Bearer ${bearers[step]}` } })
    assert.equal(response.json().data?.status, status, response.body)
  }
})

test('a ride left unfinished does not swallow the next one', { skip: !enabled }, async () => {
  const fixture = await rideFixture()
  const first = await fixture.start()
  const second = await fixture.start()
  assert.notEqual(first, second)
  await fixture.upload([fixture.proof(second, 60)])
  await fixture.send('RIDE_COMPLETED')
  assert.equal((await prisma.ride.findUniqueOrThrow({ where: { id: second } })).state, 'COMPLETED')
  assert.deepEqual((await fixture.earnings()).map(entry => entry.type), ['AD_INCENTIVE', 'BASE_COMPENSATION'])
})

test('a completed ride pays its base when no advertising could play at all', { skip: !enabled }, async () => {
  const fixture = await rideFixture()
  await fixture.start()
  await fixture.send('RIDE_COMPLETED')
  assert.deepEqual((await fixture.earnings()).map(entry => [entry.type, entry.amountMinor]), [['BASE_COMPENSATION', 800n]])
})

test('ending a duty session records the base its plan agreed', { skip: !enabled }, async () => {
  const fixture = await rideFixture()
  const driver = await prisma.dutySession.findFirstOrThrow({ orderBy: { createdAt: 'desc' }, include: { driver: true } })
  await prisma.compensationPlan.updateMany({ where: { id: { in: (await prisma.driverCompensation.findMany({ where: { driverId: driver.driverId } })).map(item => item.planId) } }, data: { rules: { basePaise: 500, baseBasis: 'DUTY_SESSION', minDutyMinutes: 0, maxBasePerDay: 1, ridePaise: 0, adPerMinutePaise: 0, compensateCachedPlays: false } } })
  const bearer = (await issueTokens(driver.driver.userId, 'DRIVER', driver.driverId)).accessToken
  const stop = () => app.inject({ method: 'POST', url: `/api/driver/duty-sessions/${driver.id}/stop`, headers: { authorization: `Bearer ${bearer}` }, payload: { idempotencyKey: randomUUID() } })
  assert.equal((await stop()).statusCode, 200)
  assert.equal((await stop()).statusCode, 200)
  assert.deepEqual((await fixture.earnings()).map(entry => [entry.type, entry.amountMinor]), [['BASE_COMPENSATION', 500n]])
})

test('a ride cancelled under way ends cancelled and earns nothing', { skip: !enabled }, async () => {
  const fixture = await rideFixture()
  const rideId = await fixture.start()
  await fixture.upload([fixture.proof(rideId, 60)])
  assert.equal((await fixture.send('RIDE_CANCELLED')).statusCode, 200)
  assert.equal((await fixture.send('RIDE_COMPLETED')).statusCode, 200)
  await prisma.$transaction(tx => accrueRide(tx, rideId))
  assert.equal((await prisma.ride.findUniqueOrThrow({ where: { id: rideId } })).state, 'CANCELLED')
  assert.deepEqual(await fixture.earnings(), [])
  const session = await prisma.campaignSession.findFirstOrThrow({ where: { rideId } })
  assert.equal(session.status, 'CANCELLED')
  assert.ok(session.endedAt)
  const ride = await prisma.ride.findUniqueOrThrow({ where: { id: rideId } })
  assert.equal(await prisma.displayCommand.count({ where: { displayId: ride.displayId!, commandType: 'STOP_SESSION' } }), 1)
})

test('a ride the earlier rule completed despite its cancellation is not accrued afterwards', { skip: !enabled }, async () => {
  const fixture = await rideFixture()
  const rideId = await fixture.start()
  // As the earlier release left it: the cancellation recorded on a ride marked complete.
  await prisma.rideEvent.create({ data: { eventId: randomUUID(), rideId, provider: 'OORO_NATIVE', eventType: 'RIDE_CANCELLED', occurredAt: new Date(), confidence: 1 } })
  await prisma.ride.update({ where: { id: rideId }, data: { state: 'COMPLETED', completedAt: new Date() } })
  await prisma.$transaction(tx => accrueRide(tx, rideId))
  assert.deepEqual(await fixture.earnings(), [])
})

test('another driver reusing an event id is told so, not that it was already received', { skip: !enabled }, async () => {
  const first = await rideFixture(), second = await rideFixture()
  const eventId = randomUUID()
  assert.equal((await first.send('RIDE_ACCEPTED', eventId)).json().data[0].state, 'RIDE_ACCEPTED')
  assert.equal((await first.send('RIDE_ACCEPTED', eventId)).json().data[0].duplicate, true)
  const reply = await second.send('RIDE_ACCEPTED', eventId)
  assert.equal(reply.statusCode, 200, reply.body)
  assert.equal(reply.json().data[0].duplicate, undefined)
  assert.equal(reply.json().data[0].rejected?.code, 'EVENT_ID_CONFLICT')
  assert.equal(await prisma.ride.count({ where: { driverId: second.driverId } }), 0)
  assert.equal((await prisma.mobilityEvent.findUniqueOrThrow({ where: { eventId } })).driverId, first.driverId)
})

test('plays shown before a cancellation count for the advertiser, whether they upload before or after it', { skip: !enabled }, async () => {
  const fixture = await rideFixture()
  const rideId = await fixture.start()
  const session = await prisma.campaignSession.findFirstOrThrow({ where: { rideId } })
  const late = fixture.proof(rideId, 60, { campaignSessionId: session.id })
  await fixture.upload([fixture.proof(rideId, 60, { campaignSessionId: session.id })])
  await fixture.send('RIDE_CANCELLED')
  const reply = await fixture.upload([late])
  assert.deepEqual(reply.json().data.rejected, [], reply.body)
  const delivered = { campaignId: fixture.campaignId, completed: true, status: 'VALID' }
  assert.equal((await playTotals(prisma, delivered)).plays, 2)
  assert.equal((await playTotals(prisma, delivered)).seconds, 120)
  assert.deepEqual((await playsBy(prisma, ['displayId'], delivered)).map(row => [row.displayId, row.plays]), [[fixture.displayId, 2]])
  const admin = await prisma.user.create({ data: { role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const bearer = (await issueTokens(admin.id, 'SUPER_ADMIN', undefined, { mfaVerifiedAt: new Date() })).accessToken
  const report = await app.inject({ method: 'GET', url: `/api/admin/campaigns/${fixture.campaignId}/qr-analytics`, headers: { authorization: `Bearer ${bearer}` } })
  assert.equal(report.json().data?.completedPlays, 2, report.body)
  // The same plays pay the driver nothing.
  assert.deepEqual(await fixture.earnings(), [])
})

test('duty pay is unaffected by a ride cancelled during the duty', { skip: !enabled }, async () => {
  const fixture = await rideFixture()
  const assigned = await prisma.driverCompensation.findFirstOrThrow({ where: { driverId: fixture.driverId } })
  await prisma.compensationPlan.update({ where: { id: assigned.planId }, data: { rules: { basePaise: 500, baseBasis: 'DUTY_SESSION', minDutyMinutes: 0, maxBasePerDay: 2, ridePaise: 50, adPerMinutePaise: 100, compensateCachedPlays: false } } })
  const earlier = await prisma.dutySession.create({ data: { driverId: fixture.driverId, status: 'ENDED', startedAt: new Date(Date.now() - 1000), endedAt: new Date() } })
  await prisma.$transaction(tx => accrueDuty(tx, earlier.id))
  const rideId = await fixture.start()
  await fixture.upload([fixture.proof(rideId, 60)])
  await fixture.send('RIDE_CANCELLED')
  const current = await prisma.dutySession.findFirstOrThrow({ where: { driverId: fixture.driverId, endedAt: null }, include: { driver: true } })
  const bearer = (await issueTokens(current.driver.userId, 'DRIVER', fixture.driverId)).accessToken
  const stopped = await app.inject({ method: 'POST', url: `/api/driver/duty-sessions/${current.id}/stop`, headers: { authorization: `Bearer ${bearer}` }, payload: { idempotencyKey: randomUUID() } })
  assert.equal(stopped.statusCode, 200, stopped.body)
  assert.deepEqual((await fixture.earnings()).map(entry => [entry.type, entry.amountMinor, entry.status]), [['BASE_COMPENSATION', 500n, 'PENDING'], ['BASE_COMPENSATION', 500n, 'PENDING']])
})

test('finance cannot verify or release pay on a cancelled ride, only reverse it', { skip: !enabled }, async () => {
  const fixture = await rideFixture()
  const rideId = await fixture.start()
  // As the earlier release left it: paid for a ride it completed despite the cancellation.
  await prisma.rideEvent.create({ data: { eventId: randomUUID(), rideId, provider: 'OORO_NATIVE', eventType: 'RIDE_CANCELLED', occurredAt: new Date(), confidence: 1 } })
  await prisma.ride.update({ where: { id: rideId }, data: { state: 'COMPLETED', completedAt: new Date() } })
  const entry = (status: string) => prisma.earningEntry.create({ data: { driverId: fixture.driverId, rideId, type: 'RIDE_EARNING', amountMinor: 700n, status } })
  const pending = await entry('PENDING'), verified = await entry('VERIFIED')
  const staff = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } })
  const bearer = (await issueTokens(staff.id, 'FINANCE', undefined, { mfaVerifiedAt: new Date() })).accessToken
  const step = (id: string, name: string) => app.inject({ method: 'POST', url: `/api/admin/earnings/${id}/${name}`, headers: { authorization: `Bearer ${bearer}` }, payload: { reason: 'Cancelled ride' } })
  for (const [id, name] of [[pending.id, 'verify'], [verified.id, 'release']]) {
    const reply = await step(id!, name!)
    assert.equal(reply.json().error?.code, 'RIDE_CANCELLED', reply.body)
  }
  assert.deepEqual((await fixture.earnings()).map(item => item.status).sort(), ['PENDING', 'VERIFIED'])
  assert.equal((await step(pending.id, 'reverse')).json().data?.status, 'REVERSED')
})
