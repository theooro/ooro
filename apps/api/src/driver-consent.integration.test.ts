import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('duty needs separate consent, withdrawal ends it, and history is kept', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const user = await prisma.user.create({ data: { email: `consent-${run}@example.test`, role: 'DRIVER', accountStatus: 'ACTIVE', driver: { create: { onboardingStatus: 'APPROVED' } } }, include: { driver: true } })
  const driverId = user.driver!.id
  await prisma.vehicle.create({ data: { driverId, type: 'AUTO', registrationNumber: `KA-C-${run}`, manufacturer: 'Bajaj', model: 'RE', status: 'VERIFIED' } })
  await prisma.kycDocument.createMany({ data: ['AADHAAR', 'PAN', 'DRIVING_LICENCE', 'RC'].map(documentType => ({ driverId, documentType, storageKey: `test/${run}/${documentType}`, status: 'VERIFIED', scanStatus: 'CLEAN' })) })
  await prisma.driverConsent.createMany({ data: (await prisma.agreementVersion.findMany({ where: { required: true } })).map(agreement => ({ driverId, agreementVersionId: agreement.id })) })
  const headers = { authorization: `Bearer ${(await issueTokens(user.id, 'DRIVER', driverId)).accessToken}` }
  const get = async (url: string) => (await app.inject({ method: 'GET', url, headers })).json().data
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, headers, payload })
  const startDuty = () => post('/api/driver/duty-sessions', { idempotencyKey: `consent-${randomUUID()}` })
  const point = () => ({ points: [{ timestamp: new Date().toISOString(), latitude: 12.9, longitude: 77.5, accuracy: 8 }] })

  const offered = await get('/api/driver/consent?locale=kn')
  assert.deepEqual(offered.items.map((item: { state: string }) => item.state), ['MISSING', 'MISSING'])
  assert.ok(offered.items.every((item: { draft: boolean; body: string }) => item.draft && /[ಀ-೿]/.test(item.body)))
  const grant = (item: { purpose: string; version: number; contentHash: string }, change: object = {}) => post('/api/driver/consent', { purpose: item.purpose, version: item.version, locale: 'kn', contentHash: item.contentHash, ...change })
  const [location, processing] = offered.items

  // A reported Android permission is not consent.
  for (const permission of ['LOCATION', 'DATA_PROCESSING']) await app.inject({ method: 'PATCH', url: '/api/driver/permissions', headers, payload: { permission, granted: true } })
  assert.equal((await startDuty()).statusCode, 409)
  assert.equal((await grant(location, { contentHash: '0'.repeat(64) })).statusCode, 409, 'must agree to the wording that is current')
  assert.equal((await grant(location)).statusCode, 200)
  assert.equal((await startDuty()).statusCode, 409, 'one consent is not both')
  assert.equal((await grant(processing)).statusCode, 200)
  assert.equal((await grant(processing)).statusCode, 200)
  assert.equal((await get('/api/driver/consent/history')).length, 2, 'repeating a grant adds nothing')

  const duty = await startDuty()
  assert.equal(duty.statusCode, 200, duty.body)
  const locations = `/api/driver/duty-sessions/${duty.json().data.id}/locations`
  assert.equal((await post(locations, point())).statusCode, 200)

  assert.equal((await post('/api/driver/consent/withdraw', { purpose: 'LOCATION' })).statusCode, 200)
  const session = await prisma.dutySession.findUniqueOrThrow({ where: { id: duty.json().data.id } })
  assert.deepEqual([session.status, session.endReason], ['ENDED', 'CONSENT_WITHDRAWN'])
  assert.notEqual((await post(locations, point())).statusCode, 200)
  assert.equal(await prisma.dutyLocationEvent.count({ where: { driverId } }), 1, 'earlier records stay, nothing new is added')
  assert.equal((await startDuty()).statusCode, 409)

  assert.equal((await grant(location)).statusCode, 200)
  const resumed = await startDuty()
  assert.equal(resumed.statusCode, 200)
  // A point captured while consent was withdrawn is not stored by a later upload.
  const stale = { points: [{ ...point().points[0], timestamp: new Date(Date.now() - 3_600_000).toISOString() }] }
  assert.equal((await post(`/api/driver/duty-sessions/${resumed.json().data.id}/locations`, stale)).statusCode, 200)
  assert.equal(await prisma.dutyLocationEvent.count({ where: { driverId } }), 1)
  // A phone whose clock runs behind still has its consented points kept, and only those.
  const behind = 30_000
  const send = (capturedMsAgo: number) => app.inject({ method: 'POST', url: `/api/driver/duty-sessions/${resumed.json().data.id}/locations`, headers: { ...headers, 'x-ooro-device-time': String(Date.now() - behind) }, payload: { points: [{ ...point().points[0], timestamp: new Date(Date.now() - behind - capturedMsAgo).toISOString() }] } })
  assert.equal((await send(0)).json().data.accepted, 1, 'captured just now, by the phone clock')
  assert.equal((await send(3_600_000)).json().data.accepted, 0, 'captured before consent, by the same clock')
  // Points are acknowledged one by one, and a session that has ended still takes what was captured during it.
  const upload = (sessionId: string, points: object[]) => app.inject({ method: 'POST', url: `/api/driver/duty-sessions/${sessionId}/locations`, headers, payload: { points } })
  const captured = { id: randomUUID(), timestamp: new Date().toISOString(), latitude: 12.9, longitude: 77.5, accuracy: 8 }
  const broken = { id: randomUUID(), timestamp: new Date().toISOString(), latitude: 999, longitude: 77.5, accuracy: 8 }
  assert.equal((await post(`/api/driver/duty-sessions/${resumed.json().data.id}/stop`, { reason: 'DRIVER_ENDED', idempotencyKey: `stop-${randomUUID()}` })).statusCode, 200)
  const late = (await upload(resumed.json().data.id, [captured, broken])).json().data
  assert.deepEqual(late.acceptedIds, [captured.id], 'one bad record does not take the batch with it')
  assert.deepEqual(late.rejected, [{ id: broken.id, reason: 'INVALID' }])
  // A repeat is acknowledged again and stored once.
  const stored = await prisma.dutyLocationEvent.count({ where: { driverId } })
  assert.deepEqual((await upload(resumed.json().data.id, [captured])).json().data.acceptedIds, [captured.id])
  assert.equal(await prisma.dutyLocationEvent.count({ where: { driverId } }), stored)
  const afterwards = { ...captured, id: randomUUID(), timestamp: new Date(Date.now() + 600_000).toISOString() }
  assert.deepEqual((await upload(resumed.json().data.id, [afterwards])).json().data.rejected, [{ id: afterwards.id, reason: 'OUTSIDE_SESSION' }])
  // The first session ran while consent stood and ended in a withdrawal; what was captured before it is kept.
  const earlier = { ...captured, id: randomUUID(), timestamp: new Date(session.startedAt.getTime() + 1).toISOString() }
  assert.deepEqual((await upload(session.id, [earlier])).json().data.acceptedIds, [earlier.id])
  const history = await get('/api/driver/consent/history')
  assert.deepEqual(history.map((row: { action: string; purpose: string }) => `${row.action} ${row.purpose}`), ['GRANTED LOCATION', 'WITHDRAWN LOCATION', 'GRANTED DATA_PROCESSING', 'GRANTED LOCATION'])
  assert.equal(await prisma.auditLog.count({ where: { actorId: user.id, action: { startsWith: 'DRIVER_CONSENT_' } } }), 4)
})
