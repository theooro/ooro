import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'
import { ingestPulseBatch } from './pulse-ingest.js'
import { purgePulse, recomputePulse, sweepPulse } from './domain/pulse-store.js'
import { PULSE_ALGORITHM } from './domain/pulse.js'
import { CONSENT_DOCUMENTS, CONSENT_PURPOSES } from './domain/consent-documents.js'
import { consentHash, missingConsents } from './domain/driver-consent.js'

const enabled = process.env.OORO_PULSE_TESTS === 'true' && /@127\.0\.0\.1:\d+\/(ooro_test|pulse_)/.test(process.env.DATABASE_URL ?? '')
const MINUTE = 60_000, DAY = 86_400_000

test('Pulse ingestion, consent, summaries, staff access and retention', { skip: !enabled }, async t => {
  process.env.OORO_PULSE_ENABLED = 'true'
  const userIds: string[] = [], driverIds: string[] = []
  const staff = async (role: string) => {
    const user = await prisma.user.create({ data: { name: `Synthetic ${role}`, email: `pulse-${role}-${randomUUID()}@example.test`, role, accountStatus: 'ACTIVE' } })
    userIds.push(user.id)
    return { authorization: `Bearer ${(await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken}` }
  }
  const person = async () => {
    const user = await prisma.user.create({ data: { name: 'Synthetic driver', phone: `pulse-${randomUUID()}`, role: 'DRIVER', accountStatus: 'ACTIVE' } })
    const driver = await prisma.driver.create({ data: { userId: user.id } })
    userIds.push(user.id); driverIds.push(driver.id)
    await prisma.driverConsentEvent.createMany({ data: CONSENT_PURPOSES.map(purpose => ({ driverId: driver.id, purpose, action: 'GRANTED', version: CONSENT_DOCUMENTS[purpose].version, locale: 'en', contentHash: consentHash(purpose, 'en'), source: 'DRIVER_APP', createdAt: new Date(Date.now() - DAY) })) })
    const installationId = `pulse-${randomUUID()}`
    const device = await prisma.driverDevice.create({ data: { driverId: driver.id, installationId } })
    const headers = { authorization: `Bearer ${(await issueTokens(user.id, 'DRIVER', driver.id)).accessToken}` }
    return { id: driver.id, userId: user.id, installationId, driverDeviceId: device.id, headers, principal: { driverId: driver.id, userId: user.id } }
  }
  type Person = Awaited<ReturnType<typeof person>>
  const call = (method: 'GET' | 'POST', url: string, headers: Record<string, string>, payload?: object) => app.inject({ method, url, headers, ...(payload ? { payload } : {}) })
  const consent = async (who: Person) => {
    const view = (await call('GET', '/api/driver/pulse/consent', who.headers)).json().data
    const reply = await call('POST', '/api/driver/pulse/consent', who.headers, { version: view.version, locale: view.locale, contentHash: view.contentHash })
    assert.equal(reply.statusCode, 200, reply.body)
    // Back-dated so that samples can be from earlier in the trip.
    await prisma.driverConsentEvent.updateMany({ where: { driverId: who.id, purpose: 'PULSE' }, data: { createdAt: new Date(Date.now() - DAY) } })
  }
  const duty = (who: Person, startedMinutesAgo = 30, extra: { endedAt?: Date } = {}) =>
    prisma.dutySession.create({ data: { driverId: who.id, driverDeviceId: who.driverDeviceId, vehicleId: randomUUID(), startedAt: new Date(Date.now() - startedMinutesAgo * MINUTE), ...(extra.endedAt ? { endedAt: extra.endedAt, status: 'ENDED' } : {}) } })
  const sample = (at: number, steps: number, extra: Record<string, unknown> = {}) => ({ eventId: randomUUID(), sequence: steps, signal: 'LOCATION', observedAt: new Date(at).toISOString(), latitude: 12 + steps * 0.001, longitude: 77, accuracyM: 5, ...extra })
  const batch = (dutySessionId: string, samples: unknown[], extra: Record<string, unknown> = {}) => ({ schemaVersion: 1, batchId: randomUUID(), producer: { id: 'installation-synthetic', type: 'DRIVER_PHONE' }, consentVersion: 1, dutySessionId, shiftId: null, samples, ...extra })
  const upload = (who: Person, body: object, headers: Record<string, string> = {}) => call('POST', '/api/driver/pulse/batches', { ...who.headers, ...headers }, { ...body, producer: { id: who.installationId, type: 'DRIVER_PHONE' } })
  const reasons = (data: { results: Array<{ status: string; reason?: string }> }) => data.results.map(row => row.reason ?? row.status)
  const stored = (who: Person) => prisma.pulseSample.count({ where: { driverId: who.id } })

  t.after(async () => {
    await prisma.pulseSession.deleteMany({ where: { driverId: { in: driverIds } } })
    await prisma.driverShift.deleteMany({ where: { driverId: { in: driverIds } } })
    await prisma.dutySession.deleteMany({ where: { driverId: { in: driverIds } } })
    await prisma.driverConsentEvent.deleteMany({ where: { driverId: { in: driverIds } } })
    await prisma.driver.deleteMany({ where: { id: { in: driverIds } } })
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.adminLoginAttempt.deleteMany({ where: { key: { startsWith: 'pulse:' } } })
    // AuditLog rows may be append-only and keep their actor, so the staff accounts stay.
    await app.close()
  })

  await t.test('switched off, every route refuses', async () => {
    const who = await person()
    const admin = await staff('ADMIN')
    delete process.env.OORO_PULSE_ENABLED
    const replies = [
      await call('GET', '/api/driver/pulse/consent', who.headers),
      await call('POST', '/api/driver/pulse/consent/withdraw', who.headers, {}),
      await upload(who, batch(randomUUID(), [sample(Date.now(), 0)])),
      await call('GET', '/api/driver/pulse/trips', who.headers),
      await call('GET', '/api/admin/pulse', admin),
    ]
    for (const reply of replies) { assert.equal(reply.statusCode, 404, reply.body); assert.equal(reply.json().error.code, 'PULSE_DISABLED') }
    await assert.rejects(ingestPulseBatch(who.principal, batch(randomUUID(), [sample(Date.now(), 0)])), { code: 'PULSE_DISABLED' })
    process.env.OORO_PULSE_ENABLED = 'true'
  })

  await t.test('consent is separate: needed for Pulse, never for duty', async () => {
    const who = await person(), session = await duty(who)
    const refused = await upload(who, batch(session.id, [sample(Date.now() - MINUTE, 0)]))
    assert.equal(refused.statusCode, 403)
    assert.equal(refused.json().error.code, 'PULSE_CONSENT_REQUIRED')
    assert.deepEqual(await missingConsents(prisma, who.id), [])
    await consent(who)
    assert.equal((await upload(who, batch(session.id, [sample(Date.now() - MINUTE, 0)]))).statusCode, 200)
    // Without location consent nothing is taken either.
    await prisma.driverConsentEvent.create({ data: { driverId: who.id, purpose: 'LOCATION', action: 'WITHDRAWN', version: 1, locale: 'en', contentHash: consentHash('LOCATION', 'en'), source: 'DRIVER_APP' } })
    assert.equal((await upload(who, batch(session.id, [sample(Date.now() - 30_000, 1)]))).json().error.code, 'CONSENT_REQUIRED')
  })

  await t.test('idempotent per batch and per sample', async () => {
    const who = await person(), session = await duty(who)
    await consent(who)
    const start = Date.now() - 10 * MINUTE
    const body = batch(session.id, [sample(start, 0), sample(start + 10_000, 1)])
    const [first, second] = await Promise.all([upload(who, body), upload(who, body)])
    assert.equal(first.statusCode, 200, first.body)
    assert.deepEqual(second.json().data, first.json().data)
    assert.deepEqual(reasons(first.json().data), ['STORED', 'STORED'])
    assert.equal(await stored(who), 2)
    const again = await upload(who, batch(session.id, [body.samples[0], { ...(body.samples[1] as object), latitude: 13 }]))
    assert.deepEqual(reasons(again.json().data), ['DUPLICATE', 'CONFLICT'])
    assert.equal(await stored(who), 2)
    const reused = await upload(who, { ...body, samples: [sample(start + 20_000, 2)] })
    assert.equal(reused.statusCode, 409)
    assert.equal(reused.json().error.code, 'BATCH_CONFLICT')
    // A relay hands over the same payload through the same function.
    assert.deepEqual(await ingestPulseBatch({ ...who.principal, via: 'RELAY' }, { ...body, producer: { id: who.installationId, type: 'DRIVER_PHONE' } }), first.json().data)
  })

  await t.test('producer is bound to the authenticated driver and duty device, including receipt replay', async () => {
    const who = await person(), other = await person(), session = await duty(who)
    await consent(who)
    const body = batch(session.id, [sample(Date.now() - MINUTE, 0)])
    const forged = await call('POST', '/api/driver/pulse/batches', who.headers, { ...body, producer: { id: other.installationId, type: 'DRIVER_PHONE' } })
    assert.equal(forged.statusCode, 403)
    assert.equal(await stored(who), 0)
    const accepted = await upload(who, body)
    assert.equal(accepted.json().data.counts.stored, 1)
    await prisma.driverDevice.update({ where: { id: who.driverDeviceId }, data: { revokedAt: new Date() } })
    assert.equal((await upload(who, body)).statusCode, 403)
  })

  await t.test('unknown personal fields are refused and changes to signal metadata conflict', async () => {
    const who = await person(), session = await duty(who)
    await consent(who)
    const value = sample(Date.now() - MINUTE, 0, { speedMps: 10, speedAccuracyMps: 1 })
    const extra = await upload(who, batch(session.id, [{ ...value, passengerName: 'Synthetic passenger' }]))
    assert.deepEqual(reasons(extra.json().data), ['INVALID'])
    assert.equal(await stored(who), 0)
    await upload(who, batch(session.id, [value]))
    for (const changed of [{ speedMps: 20 }, { sequence: 2 }, { qualityFlags: ['CHANGED'] }, { bearingDeg: 20 }]) {
      assert.deepEqual(reasons((await upload(who, batch(session.id, [{ ...value, ...changed }]))).json().data), ['CONFLICT'])
    }
    assert.equal(await stored(who), 1)
  })

  await t.test('each record is judged on its own', async () => {
    const who = await person(), session = await duty(who, 30)
    await consent(who)
    const now = Date.now()
    const reply = await upload(who, batch(session.id, [
      sample(now - 5 * MINUTE, 0),
      sample(now - 45 * MINUTE, 1),
      sample(now + 30 * MINUTE, 2),
      sample(now - 4 * MINUTE, 3, { latitude: 200 }),
      sample(now - 3 * MINUTE, 4, { signal: 'MOTION_WINDOW' }),
      { nonsense: true },
    ]))
    assert.deepEqual(reasons(reply.json().data), ['STORED', 'OUTSIDE_SESSION', 'FUTURE', 'INVALID', 'UNSUPPORTED_SIGNAL', 'INVALID'])
    assert.deepEqual(reply.json().data.counts, { stored: 1, duplicate: 0, rejected: 5, retry: 0 })
    const tooMany = await upload(who, batch(session.id, Array.from({ length: 201 }, (_, i) => sample(now - MINUTE + i, i))))
    assert.equal(tooMany.statusCode, 422)
  })

  await t.test('phone clock: small skew is corrected, large skew is asked for again', async () => {
    const who = await person(), session = await duty(who, 30)
    await consent(who)
    const now = Date.now()
    // Five minutes fast: this sample would look like the future without correction.
    const fast = await upload(who, batch(session.id, [sample(now + 4 * MINUTE, 0)]), { 'x-ooro-device-time': String(now + 5 * MINUTE) })
    assert.deepEqual(reasons(fast.json().data), ['STORED'])
    const wild = batch(session.id, [sample(now + 120 * MINUTE, 1)])
    const skewed = await upload(who, wild, { 'x-ooro-device-time': String(now + 121 * MINUTE) })
    assert.deepEqual(skewed.json().data.results.map((row: { status: string; reason: string }) => [row.status, row.reason]), [['RETRY', 'CLOCK_SKEW']])
    // Not cached: the same batch is judged again once the clock is right.
    const corrected = await upload(who, wild, { 'x-ooro-device-time': String(Date.now()) })
    assert.deepEqual(reasons(corrected.json().data), ['FUTURE'])
  })

  await t.test('a shift change closes the earlier sampling session', async () => {
    const who = await person(), other = await person(), session = await duty(who, 60)
    await consent(who); await consent(other)
    const now = Date.now()
    const shift = (vehicleId: string, from: number, to: number | null) => prisma.driverShift.create({ data: { accessId: randomUUID(), driverId: who.id, vehicleId, displayId: randomUUID(), startedAt: new Date(now - from * MINUTE), endedAt: to === null ? null : new Date(now - to * MINUTE) } })
    const vehicles = [randomUUID(), randomUUID()]
    const first = await shift(vehicles[0]!, 40, 20), second = await shift(vehicles[1]!, 20, null)
    const oldShift = await upload(who, batch(session.id, [sample(now - 30 * MINUTE, 0), sample(now - 10 * MINUTE, 1)], { shiftId: first.id }))
    assert.deepEqual(reasons(oldShift.json().data), ['STORED', 'ASSIGNMENT_CHANGED'])
    const newShift = await upload(who, batch(session.id, [sample(now - 10 * MINUTE, 1)], { shiftId: second.id }))
    assert.deepEqual(reasons(newShift.json().data), ['STORED'])
    const noShift = await upload(who, batch(session.id, [sample(now - 50 * MINUTE, 2), sample(now - 30 * MINUTE + 1000, 3)]))
    assert.deepEqual(reasons(noShift.json().data), ['STORED', 'ASSIGNMENT_CHANGED'])
    const sessions = await prisma.pulseSession.findMany({ where: { driverId: who.id } })
    assert.equal(sessions.length, 3)
    assert.equal(sessions.find(row => row.shiftId === first.id)!.vehicleId, vehicles[0])
    // Somebody else's duty or shift is refused outright.
    const theirs = await upload(other, batch(session.id, [sample(now - MINUTE, 0)]))
    assert.equal(theirs.statusCode, 403)
    assert.equal(theirs.json().error.code, 'NOT_ASSIGNED')
    const otherDuty = await duty(other)
    assert.equal((await upload(other, batch(otherDuty.id, [sample(now - MINUTE, 0)], { shiftId: first.id }))).json().error.code, 'NOT_ASSIGNED')
  })

  await t.test('late and out-of-order data after duty ends is accepted and recomputed', async () => {
    const who = await person()
    await consent(who)
    const end = Date.now() - 5 * MINUTE
    const session = await duty(who, 6 + 40 / 60, { endedAt: new Date(end) })
    const start = +session.startedAt
    const points = Array.from({ length: 11 }, (_, i) => sample(start + i * 10_000, i))
    const firstBatch = await upload(who, batch(session.id, points.slice(6).reverse()))
    assert.equal(firstBatch.json().data.counts.stored, 5)
    await sweepPulse(prisma)
    const partial = (await call('GET', '/api/driver/pulse/trips', who.headers)).json().data.trips[0]
    assert.equal(partial.summary.coveredSeconds, 40)
    await upload(who, batch(session.id, points.slice(0, 6)))
    await sweepPulse(prisma)
    const read = () => prisma.pulseTripSummary.findFirstOrThrow({ where: { session: { driverId: who.id } } })
    const full = await read()
    assert.ok(Math.abs(full.distanceMeters! - 1111.9769974805074) < 0.001)
    assert.equal(full.algorithmVersion, PULSE_ALGORITHM)
    assert.equal(full.coveredSeconds, 100)
    assert.equal(full.final, true)
    const currentSession = await prisma.pulseSession.findFirstOrThrow({ where: { driverId: who.id } })
    await prisma.pulseTripSummary.deleteMany({ where: { sessionId: currentSession.id } })
    await Promise.all(Array.from({ length: 8 }, () => recomputePulse(prisma, currentSession)))
    assert.equal(await prisma.pulseTripSummary.count({ where: { session: { driverId: who.id } } }), 1)
    const concurrent = await read()
    assert.equal(concurrent.coveredSeconds, 100)
    assert.equal(concurrent.algorithmVersion, PULSE_ALGORITHM)
    assert.ok(Math.abs(concurrent.distanceMeters! - 1111.9769974805074) < 0.001)
    // Recomputing changes nothing.
    await prisma.pulseSession.updateMany({ where: { driverId: who.id }, data: { dirty: true } })
    await sweepPulse(prisma)
    assert.deepEqual({ ...await read(), computedAt: null }, { ...full, computedAt: null })
  })

  await t.test('staff see figures with their coverage, never points; the read is audited', async () => {
    const who = await person(), vehicleDuty = await duty(who)
    await consent(who)
    await upload(who, batch(vehicleDuty.id, [sample(Date.now() - 2 * MINUTE, 0), sample(Date.now() - 2 * MINUTE + 10_000, 1)]))
    await sweepPulse(prisma)
    for (const role of ['FINANCE', 'SUPPORT']) assert.equal((await call('GET', '/api/admin/pulse', await staff(role))).statusCode, 403, role)
    assert.equal((await call('GET', '/api/admin/pulse', who.headers)).statusCode, 403)
    const admin = await staff('OPERATIONS')
    const reply = await call('GET', `/api/admin/pulse?vehicleId=${vehicleDuty.vehicleId}`, admin)
    assert.equal(reply.statusCode, 200, reply.body)
    const { trips, totals } = reply.json().data
    assert.equal(trips.length, 1)
    assert.equal(typeof trips[0].summary.coverage, 'number')
    assert.equal(typeof trips[0].summary.confidence, 'string')
    assert.deepEqual([totals.trips, totals.summarised], [1, 1])
    assert.ok(!/latitude|longitude|eventId/.test(reply.body))
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'PULSE_VIEWED', requestId: reply.json().requestId } }))
    const none = await call('GET', `/api/admin/pulse?organizationId=${randomUUID()}`, admin)
    assert.deepEqual(none.json().data.trips, [])
  })

  await t.test('withdrawal deletes Pulse data, refuses replays and keeps the consent record', async () => {
    const who = await person(), session = await duty(who)
    await consent(who)
    const body = batch(session.id, [sample(Date.now() - MINUTE, 0)])
    await upload(who, body)
    const withdrawn = await call('POST', '/api/driver/pulse/consent/withdraw', who.headers, {})
    assert.equal(withdrawn.json().data.state, 'WITHDRAWN')
    assert.equal(await stored(who), 0)
    assert.equal(await prisma.pulseSession.count({ where: { driverId: who.id } }), 0)
    assert.equal(await prisma.pulseBatch.count({ where: { driverId: who.id } }), 0)
    assert.equal((await upload(who, body)).json().error.code, 'PULSE_CONSENT_REQUIRED')
    assert.equal(await prisma.driverConsentEvent.count({ where: { driverId: who.id, purpose: 'PULSE' } }), 2)
    assert.ok(await prisma.auditLog.findFirst({ where: { actorId: who.userId, action: 'PULSE_CONSENT_WITHDRAWN' } }))
    // Agreeing again does not let back in what was captured before the new agreement.
    const view = (await call('GET', '/api/driver/pulse/consent', who.headers)).json().data
    await call('POST', '/api/driver/pulse/consent', who.headers, { version: view.version, locale: 'en', contentHash: view.contentHash })
    assert.deepEqual(reasons((await upload(who, body)).json().data), ['BEFORE_CONSENT'])
  })

  await t.test('retention deletes samples but keeps the summary, then the summary', async () => {
    const who = await person(), session = await duty(who)
    await consent(who)
    await upload(who, batch(session.id, [sample(Date.now() - 2 * MINUTE, 0), sample(Date.now() - 2 * MINUTE + 10_000, 1)]))
    await purgePulse(prisma, new Date(Date.now() + 31 * DAY))
    assert.equal(await stored(who), 0)
    const kept = await prisma.pulseTripSummary.findFirstOrThrow({ where: { session: { driverId: who.id } } })
    assert.ok(Math.abs(kept.distanceMeters! - 110.85503411686224) < 0.001)
    // A purged session is never recomputed into an empty one.
    await prisma.pulseSession.updateMany({ where: { driverId: who.id }, data: { dirty: true } })
    await sweepPulse(prisma)
    assert.equal((await prisma.pulseTripSummary.findFirstOrThrow({ where: { sessionId: kept.sessionId } })).distanceMeters, kept.distanceMeters)
    assert.deepEqual(reasons((await upload(who, batch(session.id, [sample(Date.now() - MINUTE, 2)]))).json().data), ['EXPIRED'])
    await purgePulse(prisma, new Date(Date.now() + 91 * DAY))
    assert.equal(await prisma.pulseSession.count({ where: { driverId: who.id } }), 0)
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'PULSE_RETENTION_PURGED' } }))
  })

  await t.test('uploads are rate limited per driver', async () => {
    const who = await person(), session = await duty(who)
    await consent(who)
    process.env.OORO_PULSE_BATCHES_PER_15_MINUTES = '2'
    const send = () => upload(who, batch(session.id, [sample(Date.now() - MINUTE, 0)]))
    assert.equal((await send()).statusCode, 200)
    assert.equal((await send()).statusCode, 200)
    assert.equal((await send()).statusCode, 429)
    delete process.env.OORO_PULSE_BATCHES_PER_15_MINUTES
  })
})
