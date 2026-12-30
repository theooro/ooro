import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'
import { CONSENT_DOCUMENTS, CONSENT_PURPOSES } from './domain/consent-documents.js'
import { consentHash } from './domain/driver-consent.js'
import { PULSE_PURPOSE, PULSE_CONSENT_VERSION, pulseConsentHash } from './domain/pulse-consent.js'
import { pulseConfig } from './domain/pulse.js'
import { sweepPulse } from './domain/pulse-store.js'

const enabled = process.env.OORO_PULSE_TESTS === 'true' && /@127\.0\.0\.1:\d+\/(?:ooro_test|pulse_)/.test(process.env.DATABASE_URL ?? '')
test('native screen Pulse requires its own authenticated assignment and keeps source summaries separate', { skip: !enabled }, async t => {
  process.env.OORO_PULSE_ENABLED = 'true'
  const user = await prisma.user.create({ data: { role: 'DRIVER', accountStatus: 'ACTIVE' } })
  const driver = await prisma.driver.create({ data: { userId: user.id } })
  const phone = await prisma.driverDevice.create({ data: { driverId: driver.id, installationId: `pulse-native-${randomUUID()}` } })
  const token = randomUUID()
  const display = await prisma.display.create({ data: { name: 'Synthetic native screen', deviceId: `pulse-screen-${randomUUID()}`, pairingStatus: 'PAIRED', deviceTokenHash: hashSecret(token) } })
  const vehicle = await prisma.vehicle.create({ data: { driverId: driver.id, type: 'AUTO', registrationNumber: `SYN-${randomUUID()}`, manufacturer: 'Synthetic', model: 'Synthetic' } })
  const access = await prisma.driverAccess.create({ data: { driverId: driver.id, displayId: display.id, vehicleId: vehicle.id } })
  const shift = await prisma.driverShift.create({ data: { accessId: access.id, driverId: driver.id, displayId: display.id, vehicleId: vehicle.id, startedAt: new Date(Date.now() - 120_000) } })
  const duty = await prisma.dutySession.create({ data: { driverId: driver.id, driverDeviceId: phone.id, displayId: display.id, vehicleId: vehicle.id, startedAt: new Date(Date.now() - 120_000) } })
  await prisma.driverConsentEvent.createMany({ data: [
    ...CONSENT_PURPOSES.map(purpose => ({ driverId: driver.id, purpose, action: 'GRANTED', version: CONSENT_DOCUMENTS[purpose].version, locale: 'en', contentHash: consentHash(purpose, 'en'), source: 'DRIVER_APP', createdAt: new Date(Date.now() - 86_400_000) })),
    { driverId: driver.id, purpose: PULSE_PURPOSE, action: 'GRANTED', version: PULSE_CONSENT_VERSION, locale: 'en', contentHash: pulseConsentHash(pulseConfig()), source: 'DRIVER_APP', createdAt: new Date(Date.now() - 86_400_000) },
  ] })
  const screenHeaders = { authorization: `Bearer ${token}`, 'x-ooro-device-time': String(Date.now()) }
  const driverHeaders = { authorization: `Bearer ${(await issueTokens(user.id, 'DRIVER', driver.id)).accessToken}` }
  const body = (type: 'SCREEN_NATIVE' | 'DRIVER_PHONE') => ({ schemaVersion: 1, batchId: randomUUID(), producer: { id: type === 'SCREEN_NATIVE' ? display.deviceId : phone.installationId, type }, consentVersion: 1, dutySessionId: duty.id, shiftId: shift.id,
    samples: [45, 30].map((seconds, sequence) => ({ eventId: randomUUID(), sequence, signal: 'LOCATION', observedAt: new Date(Date.now() - seconds * 1000).toISOString(), latitude: 12 + sequence * 0.001, longitude: 77, accuracyM: 5 })) })
  const post = (payload: object, headers = screenHeaders) => app.inject({ method: 'POST', url: '/api/device/pulse/batches', headers, payload })
  t.after(async () => { await app.close(); await prisma.$disconnect() })

  await t.test('off remains off and device credentials are required', async () => {
    delete process.env.OORO_PULSE_ENABLED
    assert.equal((await app.inject({ method: 'GET', url: '/api/device/pulse/context', headers: screenHeaders })).statusCode, 404)
    process.env.OORO_PULSE_ENABLED = 'true'
    assert.equal((await app.inject({ method: 'GET', url: '/api/device/pulse/context' })).statusCode, 401)
    assert.equal((await app.inject({ method: 'GET', url: '/api/device/pulse/context', headers: driverHeaders })).statusCode, 401)
  })
  await t.test('context is short lived and contains no driver or raw route', async () => {
    const result = await app.inject({ method: 'GET', url: '/api/device/pulse/context', headers: screenHeaders })
    assert.equal(result.statusCode, 200, result.body)
    const context = result.json().data
    assert.equal(context.producer.id, display.deviceId)
    assert.equal(context.source, 'SCREEN')
    assert.equal(context.shiftId, shift.id)
    assert.ok(Date.parse(context.expiresAt) - Date.parse(context.serverTime) <= 20_000)
    assert.ok(!('driverId' in context) && !('latitude' in context))
  })
  await t.test('neither phone nor screen can claim the other producer type', async () => {
    assert.equal((await post(body('DRIVER_PHONE'))).statusCode, 403)
    assert.equal((await app.inject({ method: 'POST', url: '/api/driver/pulse/batches', headers: driverHeaders, payload: body('SCREEN_NATIVE') })).statusCode, 403)
    assert.equal((await post({ ...body('SCREEN_NATIVE'), producer: { id: 'not-the-paired-screen', type: 'SCREEN_NATIVE' } })).statusCode, 403)
    assert.equal((await post({ ...body('SCREEN_NATIVE'), shiftId: randomUUID() })).statusCode, 403)
  })
  await t.test('direct native receipts are idempotent and phone/screen are independently aggregated', async () => {
    const native = body('SCREEN_NATIVE')
    const result = await post(native)
    assert.equal(result.statusCode, 200, result.body)
    assert.equal(result.json().data.counts.stored, 2)
    assert.deepEqual((await post(native)).json().data, result.json().data)
    const phoneResult = await app.inject({ method: 'POST', url: '/api/driver/pulse/batches', headers: driverHeaders, payload: body('DRIVER_PHONE') })
    assert.equal(phoneResult.statusCode, 200, phoneResult.body)
    await sweepPulse(prisma)
    const sessions = await prisma.pulseSession.findMany({ where: { driverId: driver.id }, include: { summary: true } })
    assert.equal(sessions.length, 2)
    assert.deepEqual(sessions.map(row => row.source).sort(), ['PHONE', 'SCREEN'])
    for (const session of sessions) { assert.equal(session.summary?.sampleCount, 2); assert.ok((session.summary?.distanceMeters ?? 0) > 100) }
    const trips = await app.inject({ method: 'GET', url: '/api/driver/pulse/trips', headers: driverHeaders })
    assert.deepEqual(trips.json().data.trips.map((row: { source: string }) => row.source).sort(), ['PHONE', 'SCREEN'])
  })
  await t.test('revoked access denies context even while a stale shift remains open', async () => {
    await prisma.driverAccess.update({ where: { id: access.id }, data: { revokedAt: new Date() } })
    assert.equal((await app.inject({ method: 'GET', url: '/api/device/pulse/context', headers: screenHeaders })).statusCode, 403)
    assert.equal((await post(body('SCREEN_NATIVE'))).statusCode, 403)
    await prisma.driverAccess.update({ where: { id: access.id }, data: { revokedAt: null } })
  })
  await t.test('withdrawal and an ended shift stop native context and ingestion', async () => {
    await prisma.driverConsentEvent.create({ data: { driverId: driver.id, purpose: 'LOCATION', action: 'WITHDRAWN', version: 1, locale: 'en', contentHash: consentHash('LOCATION', 'en'), source: 'DRIVER_APP' } })
    assert.equal((await app.inject({ method: 'GET', url: '/api/device/pulse/context', headers: screenHeaders })).json().error.code, 'CONSENT_REQUIRED')
    assert.equal((await post(body('SCREEN_NATIVE'))).statusCode, 403)
    await prisma.driverShift.update({ where: { id: shift.id }, data: { endedAt: new Date() } })
    assert.equal((await app.inject({ method: 'GET', url: '/api/device/pulse/context', headers: screenHeaders })).json().error.code, 'PULSE_ASSIGNMENT_REQUIRED')
    assert.equal((await post(body('SCREEN_NATIVE'))).statusCode, 403)
  })
})
