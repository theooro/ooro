import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'
import { CONSENT_DOCUMENTS, CONSENT_PURPOSES } from './domain/consent-documents.js'
import { consentHash } from './domain/driver-consent.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000)

test.after(async () => { await app.close(); await prisma.$disconnect() })

async function driverFixture() {
  const user = await prisma.user.create({ data: { role: 'DRIVER', accountStatus: 'ACTIVE', driver: { create: { onboardingStatus: 'APPROVED' } } }, include: { driver: true } })
  const driverId = user.driver!.id
  await prisma.driverConsentEvent.createMany({ data: CONSENT_PURPOSES.map(purpose => ({ driverId, purpose, action: 'GRANTED', version: CONSENT_DOCUMENTS[purpose].version, locale: 'en', contentHash: consentHash(purpose, 'en'), source: 'DRIVER_APP' })) })
  await prisma.mobilityIntegration.create({ data: { driverId, provider: 'UBER', enabled: true, status: 'ACTIVE' } })
  const bearer = (await issueTokens(user.id, 'DRIVER', driverId)).accessToken
  const send = (events: object[], ownerSnapshot = true) => app.inject({ method: 'POST', url: '/api/mobility/events', headers: {
    authorization: `Bearer ${bearer}`, 'x-ooro-device-time': String(Date.now()),
    ...(ownerSnapshot ? { 'x-ooro-event-ownership': 'snapshot-v1' } : {}),
  }, payload: { events } })
  const recorded = async () => (await prisma.mobilityEvent.findMany({ where: { driverId }, orderBy: { eventId: 'asc' } })).map(row => row.eventId)
  const rides = () => prisma.ride.count({ where: { driverId } })
  return { driverId, send, recorded, rides }
}
// What the Android app sends for one captured notification.
const notification = (extra: object = {}) => ({ eventId: randomUUID(), provider: 'UBER', eventType: 'RIDE_ACCEPTED', timestamp: new Date().toISOString(), confidence: 0.9, source: 'NOTIFICATION', sourcePackage: 'com.ubercab.driver', evidenceClass: 'OBSERVED', ...extra })
type Reply = { data: Array<{ eventId: string; rejected?: { code: string } }> }
const codes = (body: Reply) => body.data.map((result) => result.rejected?.code ?? 'ACCEPTED')

test('an unacceptable event is refused on its own and the rest of the batch is stored', { skip: !enabled }, async () => {
  const driver = await driverFixture()
  const duty = await prisma.dutySession.create({ data: { driverId: driver.driverId, status: 'ACTIVE' } })
  const vehicle = await prisma.vehicle.create({ data: { driverId: driver.driverId, type: 'AUTO', registrationNumber: `MOB-${randomUUID()}`, manufacturer: 'Synthetic', model: 'Test', status: 'ACTIVE' } })
  const display = await prisma.display.create({ data: { deviceId: `mobility-${randomUUID()}`, name: 'Synthetic mobility display', vehicleId: vehicle.id, state: 'READY', deviceTokenHash: `mobility-token-${randomUUID()}` } })
  const access = await prisma.driverAccess.create({ data: { driverId: driver.driverId, vehicleId: vehicle.id, displayId: display.id } })
  const shift = await prisma.driverShift.create({ data: { accessId: access.id, driverId: driver.driverId, vehicleId: vehicle.id, displayId: display.id } })
  const events = [
    notification({ provider: 'OLA', sourcePackage: 'com.olacabs.oladriver' }),
    notification({ sourcePackage: 'com.example.fake' }),
    notification({ eventType: 'NOT_A_TYPE' }),
    notification({ dutySessionId: duty.id, assignmentEpoch: shift.id }),
  ]
  for (const attempt of [1, 2]) {
    const reply = await driver.send(events)
    assert.equal(reply.statusCode, 200, `attempt ${attempt}: ${reply.body}`)
    assert.deepEqual(codes(reply.json()), ['MOBILITY_PROVIDER_DISABLED', 'UNAPPROVED_MOBILITY_SOURCE', 'VALIDATION_ERROR', 'ACCEPTED'])
    assert.deepEqual((reply.json() as Reply).data.map((result) => result.eventId), events.map(event => event.eventId))
  }
  assert.deepEqual(await driver.recorded(), [events[3]!.eventId])
  assert.equal(await driver.rides(), 1)
})

test('legacy clients cannot upload ownerless queues or discard them on a 2xx rejection', { skip: !enabled }, async () => {
  const driver = await driverFixture()
  await prisma.dutySession.create({ data: { driverId: driver.driverId, status: 'ACTIVE' } })
  const oldApp = await driver.send([notification()], false)
  assert.equal(oldApp.statusCode, 409)
  assert.equal(oldApp.json().error.code, 'CLIENT_UPGRADE_REQUIRED')
  assert.deepEqual(await driver.recorded(), [])
  assert.equal(await driver.rides(), 0)

  const upgradedButUnowned = await driver.send([notification()])
  assert.equal(upgradedButUnowned.statusCode, 200)
  assert.deepEqual(codes(upgradedButUnowned.json()), ['LEGACY_ASSIGNMENT_UNKNOWN'])
  assert.deepEqual(await driver.recorded(), [])
  assert.equal(await driver.rides(), 0)
})

test('a captured assignment epoch cannot be uploaded after the driver changes screen shift', { skip: !enabled }, async () => {
  const driver = await driverFixture()
  const vehicle = await prisma.vehicle.create({ data: { driverId: driver.driverId, type: 'AUTO', registrationNumber: `MOB-${randomUUID()}`, manufacturer: 'Synthetic', model: 'Test', status: 'ACTIVE' } })
  const display = await prisma.display.create({ data: { deviceId: `mobility-${randomUUID()}`, name: 'Synthetic mobility display', vehicleId: vehicle.id, state: 'READY', deviceTokenHash: `mobility-token-${randomUUID()}` } })
  const access = await prisma.driverAccess.create({ data: { driverId: driver.driverId, vehicleId: vehicle.id, displayId: display.id } })
  const shift = await prisma.driverShift.create({ data: { accessId: access.id, driverId: driver.driverId, vehicleId: vehicle.id, displayId: display.id } })
  const duty = await prisma.dutySession.create({ data: { driverId: driver.driverId, status: 'ACTIVE' } })
  const captured = notification({ dutySessionId: duty.id, assignmentEpoch: shift.id })
  const first = await driver.send([captured])
  assert.deepEqual(codes(first.json()), ['ACCEPTED'])

  await prisma.driverShift.update({ where: { id: shift.id }, data: { endedAt: new Date() } })
  await prisma.driverShift.create({ data: { accessId: access.id, driverId: driver.driverId, vehicleId: vehicle.id, displayId: display.id } })
  const stale = notification({ dutySessionId: duty.id, assignmentEpoch: shift.id })
  const refused = await driver.send([stale])
  assert.deepEqual(codes(refused.json()), ['STALE_ASSIGNMENT'])
  assert.deepEqual(await driver.recorded(), [captured.eventId])
})

test('a valid event queued after the original duty ends is still accepted for its captured shift', { skip: !enabled }, async () => {
  const driver = await driverFixture()
  const vehicle = await prisma.vehicle.create({ data: { driverId: driver.driverId, type: 'AUTO', registrationNumber: `MOB-${randomUUID()}`, manufacturer: 'Synthetic', model: 'Test', status: 'ACTIVE' } })
  const display = await prisma.display.create({ data: { deviceId: `mobility-${randomUUID()}`, name: 'Synthetic delayed display', vehicleId: vehicle.id, state: 'READY', deviceTokenHash: `mobility-token-${randomUUID()}` } })
  const access = await prisma.driverAccess.create({ data: { driverId: driver.driverId, vehicleId: vehicle.id, displayId: display.id } })
  const shift = await prisma.driverShift.create({ data: { accessId: access.id, driverId: driver.driverId, vehicleId: vehicle.id, displayId: display.id, startedAt: minutesAgo(120), endedAt: minutesAgo(30) } })
  const duty = await prisma.dutySession.create({ data: { driverId: driver.driverId, status: 'ENDED', startedAt: minutesAgo(120), endedAt: minutesAgo(30) } })
  const queued = notification({ timestamp: minutesAgo(60).toISOString(), dutySessionId: duty.id, assignmentEpoch: shift.id })
  const waiting = await driver.send([queued])
  assert.deepEqual([waiting.statusCode, waiting.json().error?.code], [409, 'DUTY_SESSION_REQUIRED'])

  await prisma.dutySession.create({ data: { driverId: driver.driverId, status: 'ACTIVE' } })
  const retried = await driver.send([queued])
  assert.deepEqual(codes(retried.json()), ['ACCEPTED'])
  assert.deepEqual(await driver.recorded(), [queued.eventId])
})

test('an event captured off duty is refused for good and never credited', { skip: !enabled }, async () => {
  const driver = await driverFixture()
  await prisma.dutySession.create({ data: { driverId: driver.driverId, status: 'ENDED', startedAt: minutesAgo(120), endedAt: minutesAgo(60) } })
  const reply = await driver.send([notification({ timestamp: minutesAgo(30).toISOString() }), notification()])
  assert.equal(reply.statusCode, 200, reply.body)
  assert.deepEqual(codes(reply.json()), ['DUTY_SESSION_REQUIRED', 'DUTY_SESSION_REQUIRED'])
  assert.deepEqual(await driver.recorded(), [])
  assert.equal(await driver.rides(), 0)
})

test('an event captured on duty but uploaded after it waits on the phone for the next duty', { skip: !enabled }, async () => {
  const driver = await driverFixture()
  const duty = await prisma.dutySession.create({ data: { driverId: driver.driverId, status: 'ENDED', startedAt: minutesAgo(120), endedAt: minutesAgo(60) } })
  const vehicle = await prisma.vehicle.create({ data: { driverId: driver.driverId, type: 'AUTO', registrationNumber: `MOB-${randomUUID()}`, manufacturer: 'Synthetic', model: 'Test', status: 'ACTIVE' } })
  const display = await prisma.display.create({ data: { deviceId: `mobility-${randomUUID()}`, name: 'Synthetic delayed display', vehicleId: vehicle.id, state: 'READY', deviceTokenHash: `mobility-token-${randomUUID()}` } })
  const access = await prisma.driverAccess.create({ data: { driverId: driver.driverId, vehicleId: vehicle.id, displayId: display.id } })
  const shift = await prisma.driverShift.create({ data: { accessId: access.id, driverId: driver.driverId, vehicleId: vehicle.id, displayId: display.id, startedAt: minutesAgo(120), endedAt: minutesAgo(60) } })
  const late = notification({ timestamp: minutesAgo(90).toISOString(), dutySessionId: duty.id, assignmentEpoch: shift.id })
  const offDuty = notification({ timestamp: minutesAgo(30).toISOString() })

  // Older apps delete everything on success, so success would lose this event.
  const waiting = await driver.send([offDuty, late])
  assert.deepEqual([waiting.statusCode, waiting.json().error?.code], [409, 'DUTY_SESSION_REQUIRED'])
  assert.deepEqual(await driver.recorded(), [])

  await prisma.dutySession.create({ data: { driverId: driver.driverId, status: 'ACTIVE' } })
  const reply = await driver.send([late])
  assert.equal(reply.statusCode, 200, reply.body)
  assert.deepEqual(codes(reply.json()), ['ACCEPTED'])
  assert.deepEqual(await driver.recorded(), [late.eventId])
})
