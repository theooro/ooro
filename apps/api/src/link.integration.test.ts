import assert from 'node:assert/strict'
import test from 'node:test'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'
import { contentDigest, LINK_LIMITS, LINK_TYP, seal, signJws, verifyJws, type LinkEnvelope } from './domain/link-protocol.js'
import { CONSENT_DOCUMENTS, CONSENT_PURPOSES } from './domain/consent-documents.js'
import { consentHash } from './domain/driver-consent.js'
import { pulseConfig } from './domain/pulse.js'
import { pulseConsentHash } from './domain/pulse-consent.js'
import { purgeExpiredLinkLocations } from './link-runtime.js'

const enabled = process.env.OORO_LINK_TESTS === 'true' && /^postgresql:\/\/[^@]+@127\.0\.0\.1:56512\/ooro_test_link(?:\?|$)/.test(process.env.DATABASE_URL ?? '')
const pair = () => generateKeyPairSync('ec', { namedCurve: 'P-256' })
const signing = pair(), sealing = pair()
const call = (method: 'GET' | 'POST', url: string, headers: Record<string, string>, payload?: object) => app.inject({ method, url, headers, ...(payload ? { payload } : {}) })

test('Link authorized direct/relay vertical slice and bounded diagnostics', { skip: !enabled }, async t => {
  process.env.OORO_LINK_SIGNING_PRIVATE_JWK = JSON.stringify(signing.privateKey.export({ format: 'jwk' }))
  process.env.OORO_LINK_SEALING_PRIVATE_JWK = JSON.stringify(sealing.privateKey.export({ format: 'jwk' }))
  process.env.OORO_LINK_ENABLED = 'true'
  t.after(async () => { await app.close(); await prisma.$disconnect() })
  async function fixture() {
    const user = await prisma.user.create({ data: { role: 'DRIVER', accountStatus: 'ACTIVE', phone: `link-${randomUUID()}` } })
    const driver = await prisma.driver.create({ data: { userId: user.id } })
    const installationId = `link-installation-${randomUUID()}`
    const device = await prisma.driverDevice.create({ data: { driverId: driver.id, installationId } })
    const vehicle = await prisma.vehicle.create({ data: { driverId: driver.id, registrationNumber: `SYN-${randomUUID()}`, type: 'AUTO', manufacturer: 'Synthetic', model: 'Test' } })
    const displayToken = randomUUID()
    const display = await prisma.display.create({ data: { name: 'Synthetic Link screen', deviceId: `link-screen-${randomUUID()}`, pairingStatus: 'PAIRED', vehicleId: vehicle.id, deviceTokenHash: hashSecret(displayToken) } })
    const access = await prisma.driverAccess.create({ data: { driverId: driver.id, displayId: display.id, vehicleId: vehicle.id } })
    const shift = await prisma.driverShift.create({ data: { accessId: access.id, driverId: driver.id, displayId: display.id, vehicleId: vehicle.id, startedAt: new Date(Date.now() - 60_000) } })
    const headers = { authorization: `Bearer ${(await issueTokens(user.id, 'DRIVER', driver.id)).accessToken}`, 'x-ooro-installation-id': installationId }
    const screenHeaders = { authorization: `Bearer ${displayToken}` }
    const phoneKeyId = randomUUID(), screenKeyId = randomUUID(), phoneKey = pair(), screenKey = pair()
    for (const [type, binding, id, key, authorization] of [['driver', installationId, phoneKeyId, phoneKey, headers], ['device', display.deviceId, screenKeyId, screenKey, screenHeaders]] as const) {
      const enrolled = await call('POST', `/api/${type}/link/keys`, authorization, { keyId: id, publicSpki: key.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), proof: await signJws({ v: 1, kid: id, deviceBinding: binding }, key.privateKey, LINK_TYP.key, id) })
      assert.equal(enrolled.statusCode, 200, enrolled.body)
    }
    const requested = await call('POST', '/api/driver/link/grants', headers, { shiftId: shift.id, phoneKeyId, screenKeyId })
    assert.equal(requested.statusCode, 200, requested.body)
    const grant = requested.json().data as { grantId: string; grant: string; expiresAt: string }
    const grantClaims = await verifyJws(grant.grant, signing.publicKey, LINK_TYP.grant) as { locationExp: number }
    let sequence = 0
    const boot = randomUUID()
    async function message(body: object = { schemaVersion: 1, network: 'OFFLINE' }, changes: Partial<LinkEnvelope> = {}) {
      const eid = changes.eid ?? randomUUID()
      const typ = changes.typ ?? 'HEARTBEAT'
      const sealed = await seal({ eid, kid: phoneKeyId, typ, body }, sealing.publicKey, 'synthetic-sealing-key')
      const envelope: LinkEnvelope = { v: 1, eid, typ, obs: Date.now(),
        exp: Date.now() + (typ === 'DRIVER_LOCATION' ? 15_000 : 60_000),
        ...(typ === 'DRIVER_LOCATION' ? { locationExp: grantClaims.locationExp } : {}),
        seq: sequence++, boot, gid: grant.grantId, sealed, ...changes }
      return { token: await signJws(envelope, phoneKey.privateKey, LINK_TYP.message, phoneKeyId), envelope }
    }
    return { user, driver, device, vehicle, display, access, shift, headers, screenHeaders, phoneKeyId, screenKeyId, phoneKey, screenKey, grant, message }
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>
  const deliver = async (f: Fixture, token: string, via: 'driver' | 'device' = 'driver') => {
    const reply = await call('POST', `/api/${via}/link/messages`, via === 'driver' ? f.headers : f.screenHeaders, { messages: [token] })
    assert.equal(reply.statusCode, 200, reply.body)
    return reply.json().data.results[0] as { receipt: string | null; code?: string }
  }
  const receipt = async (token: string | null) => {
    assert.ok(token)
    return await verifyJws(token, signing.publicKey, LINK_TYP.receipt) as { eid: string; src: string; dig: string; res: string; code: string | null }
  }

  await t.test('disabled transports and authenticated diagnostics refuse work', async () => {
    const admin = await prisma.user.create({ data: { role: 'OPERATIONS', accountStatus: 'ACTIVE' } })
    const adminHeaders = { authorization: `Bearer ${(await issueTokens(admin.id, admin.role, undefined, { mfaVerifiedAt: new Date() })).accessToken}` }
    delete process.env.OORO_LINK_ENABLED
    try {
      for (const url of ['/api/driver/link/config', '/api/device/link/config', '/api/device/link/location', '/api/admin/link']) assert.equal((await call('GET', url, url.startsWith('/api/admin/') ? adminHeaders : {})).statusCode, 404)
      assert.equal((await call('POST', '/api/driver/link/keys', {}, {})).statusCode, 404)
    } finally { process.env.OORO_LINK_ENABLED = 'true' }
  })
  await t.test('driver grant bootstrap binds the phone installation to the currently assigned screen key', async () => {
    const f = await fixture()
    const config = await call('GET', '/api/driver/link/config', f.headers)
    assert.equal(config.statusCode, 200, config.body)
    assert.equal(config.json().data.sealing.spki, sealing.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'))
    const response = await call('POST', '/api/driver/link/grants/current', f.headers, { keyId: f.phoneKeyId })
    assert.equal(response.statusCode, 200, response.body)
    const bootstrap = response.json().data
    assert.ok(Number.isFinite(Date.parse(bootstrap.serverTime)))
    const claims = await verifyJws(bootstrap.grant, signing.publicKey, LINK_TYP.grant) as {
      driver: string; screen: string; epoch: string; locationExp: number; exp: number; phoneKey: { kid: string }; screenKey: { kid: string }
    }
    assert.equal(claims.driver, f.driver.id)
    assert.equal(claims.screen, f.display.id)
    assert.equal(claims.epoch, f.shift.id)
    assert.equal(claims.phoneKey.kid, f.phoneKeyId)
    assert.equal(claims.screenKey.kid, f.screenKeyId)
    assert.ok(claims.locationExp > Date.now() && claims.locationExp <= Date.now() + LINK_LIMITS.locationAuthorizationSeconds * 1000)
    assert.ok(claims.locationExp < claims.exp)
    const currentLease = await prisma.linkGrant.findUniqueOrThrow({ where: { id: bootstrap.grantId } })
    assert.equal(claims.locationExp, +currentLease.locationAuthorizedUntil!)
    assert.equal(bootstrap.assignmentEpoch, f.shift.id)
    assert.equal((await call('POST', '/api/driver/link/grants/current', {
      ...f.headers, 'x-ooro-installation-id': `unowned-${randomUUID()}`,
    }, { keyId: f.phoneKeyId })).statusCode, 403)
  })
  await t.test('screen grant bootstrap returns only its assigned active driver phone key', async () => {
    const f = await fixture()
    const response = await call('POST', '/api/device/link/grants/current', f.screenHeaders, { keyId: f.screenKeyId })
    assert.equal(response.statusCode, 200, response.body)
    const grants = response.json().data.grants as Array<{ phoneKeyId: string; grantId: string; grant: string; assignmentEpoch: string }>
    assert.ok(Number.isFinite(Date.parse(response.json().data.serverTime)))
    assert.equal(grants.length, 1)
    assert.equal(grants[0]?.phoneKeyId, f.phoneKeyId)
    assert.equal(grants[0]?.assignmentEpoch, f.shift.id)
    const claims = await verifyJws(grants[0]!.grant, signing.publicKey, LINK_TYP.grant) as {
      driver: string; screen: string; epoch: string; locationExp: number; exp: number; phoneKey: { kid: string }; screenKey: { kid: string }
    }
    assert.equal(claims.driver, f.driver.id)
    assert.equal(claims.screen, f.display.id)
    assert.equal(claims.epoch, f.shift.id)
    assert.equal(claims.phoneKey.kid, f.phoneKeyId)
    assert.equal(claims.screenKey.kid, f.screenKeyId)
    assert.ok(claims.locationExp > Date.now() && claims.locationExp <= Date.now() + LINK_LIMITS.locationAuthorizationSeconds * 1000)
    assert.ok(claims.locationExp < claims.exp)
    const currentLease = await prisma.linkGrant.findUniqueOrThrow({ where: { id: grants[0]!.grantId } })
    assert.equal(claims.locationExp, +currentLease.locationAuthorizedUntil!)
    await prisma.linkGrant.update({ where: { id: grants[0]!.grantId }, data: { locationAuthorizedUntil: new Date(Date.now() - 1) } })
    const renewed = await call('POST', '/api/device/link/grants/current', f.screenHeaders, { keyId: f.screenKeyId })
    assert.equal(renewed.statusCode, 200, renewed.body)
    const renewedClaims = await verifyJws(renewed.json().data.grants[0].grant, signing.publicKey, LINK_TYP.grant) as { locationExp: number }
    assert.ok(renewedClaims.locationExp > Date.now() && renewedClaims.locationExp <= Date.now() + LINK_LIMITS.locationAuthorizationSeconds * 1000)
    assert.equal(renewedClaims.locationExp, +(await prisma.linkGrant.findUniqueOrThrow({ where: { id: grants[0]!.grantId } })).locationAuthorizedUntil!)
    assert.equal((await call('POST', '/api/device/link/grants/current', f.screenHeaders, { keyId: randomUUID() })).statusCode, 403)
  })
  await t.test('same event delivered directly and by its paired screen has one durable effect', async () => {
    const f = await fixture(), event = await f.message()
    const [direct, relayed] = await Promise.all([deliver(f, event.token), deliver(f, event.token, 'device')])
    const final = await deliver(f, event.token)
    const proof = await receipt(final.receipt)
    assert.equal(proof.res, 'ACCEPTED')
    assert.equal(proof.src, f.phoneKeyId)
    assert.equal(proof.dig, contentDigest(event.envelope))
    assert.equal(await prisma.linkDelivery.count({ where: { producerKeyId: f.phoneKeyId } }), 1)
    assert.equal((await prisma.linkGrant.findUniqueOrThrow({ where: { id: f.grant.grantId } })).messageCount, 1)
    const terminal = [direct, relayed].filter(value => value.receipt === final.receipt)
    assert.ok(terminal.length >= 1)
    assert.equal((await verifyJws(f.grant.grant, signing.publicKey, LINK_TYP.grant) as { epoch: string }).epoch, f.shift.id)
  })
  await t.test('driver location is assignment-bound, encrypted for its screen and independently quality-gated', async () => {
    const f = await fixture()
    const observedAt = Date.now()
    const body = {
      schemaVersion: 1, producer: { id: f.device.installationId, type: 'DRIVER_PHONE' }, driverId: f.driver.id,
      installationId: f.device.installationId, displayId: f.display.id, shiftId: f.shift.id, assignmentEpoch: f.shift.id,
      observedAt: new Date(observedAt).toISOString(), latitude: 12.9716, longitude: 77.5946, accuracyM: 14,
      speedMps: 7.5, bearingDegrees: 92, source: 'FUSED_HIGH_ACCURACY', sourceSequence: 41,
    }
    const peerSealed = await seal({ purpose: 'SCREEN_POSITIONING', body }, f.screenKey.publicKey, f.screenKeyId, LINK_TYP.peerSealed)
    const event = await f.message(body, { typ: 'DRIVER_LOCATION', obs: observedAt, peerSealed })
    const direct = await deliver(f, event.token)
    assert.equal((await receipt(direct.receipt)).res, 'ACCEPTED')
    const stored = await prisma.linkDelivery.findUniqueOrThrow({ where: { producerKeyId_eventId: { producerKeyId: f.phoneKeyId, eventId: event.envelope.eid } } })
    assert.deepEqual(stored.result, {
      type: 'DRIVER_LOCATION', schemaVersion: 1, eventId: event.envelope.eid,
      driverId: f.driver.id, installationId: f.device.installationId, displayId: f.display.id,
      shiftId: f.shift.id, assignmentEpoch: f.shift.id, observedAt: body.observedAt,
      source: body.source, sourceSequence: body.sourceSequence, liveEligible: true,
    })
    const lease = await prisma.linkLocationLease.findUniqueOrThrow({ where: { displayId: f.display.id } })
    assert.equal(lease.eventId, event.envelope.eid)
    assert.equal(lease.latitude, body.latitude)
    assert.ok(+lease.expiresAt <= observedAt + 15_000)
    assert.equal(await prisma.displayLocationEvent.count({ where: { displayId: f.display.id } }), 0)
    assert.equal((await deliver(f, event.token, 'device')).receipt, direct.receipt)
    const live = await call('GET', '/api/device/link/location', f.screenHeaders)
    assert.equal(live.statusCode, 200, live.body)
    assert.equal(live.json().data.location.eventId, event.envelope.eid)
    assert.equal(live.json().data.location.source, 'FUSED_HIGH_ACCURACY')
    assert.equal((await call('GET', '/api/device/link/location', f.headers)).statusCode, 401)

    const inaccurateAt = Date.now()
    const inaccurateBody = { ...body, observedAt: new Date(inaccurateAt).toISOString(), accuracyM: 250, sourceSequence: 42 }
    const inaccuratePeer = await seal({ purpose: 'SCREEN_POSITIONING', body: inaccurateBody }, f.screenKey.publicKey, f.screenKeyId, LINK_TYP.peerSealed)
    const inaccurate = await f.message(inaccurateBody, { typ: 'DRIVER_LOCATION', obs: inaccurateAt, peerSealed: inaccuratePeer })
    assert.equal((await receipt((await deliver(f, inaccurate.token)).receipt)).res, 'ACCEPTED')
    const retained = await prisma.linkDelivery.findUniqueOrThrow({ where: { producerKeyId_eventId: { producerKeyId: f.phoneKeyId, eventId: inaccurate.envelope.eid } } })
    assert.equal((retained.result as { liveEligible: boolean }).liveEligible, false)
    assert.equal((await prisma.linkLocationLease.findUniqueOrThrow({ where: { displayId: f.display.id } })).eventId, event.envelope.eid,
      'an inaccurate raw observation cannot replace a live screen position')
    assert.equal(await prisma.displayLocationEvent.count({ where: { displayId: f.display.id } }), 0)

    const futureAt = Date.now() + 60_000
    const futureBody = { ...body, observedAt: new Date(futureAt).toISOString(), sourceSequence: 43 }
    const futurePeer = await seal({ purpose: 'SCREEN_POSITIONING', body: futureBody }, f.screenKey.publicKey, f.screenKeyId, LINK_TYP.peerSealed)
    const future = await f.message(futureBody, { typ: 'DRIVER_LOCATION', obs: futureAt, peerSealed: futurePeer })
    const futureResult = await deliver(f, future.token)
    assert.equal(futureResult.receipt, null, 'future device time cannot consume a location authorization lease')
    assert.equal(futureResult.code, 'LINK_INVALID_LIFETIME')

    const wrongEpochBody = { ...body, observedAt: new Date(Date.now()).toISOString(), assignmentEpoch: randomUUID(), sourceSequence: 43 }
    const wrongEpochAt = Date.parse(wrongEpochBody.observedAt)
    const wrongEpochPeer = await seal({ purpose: 'SCREEN_POSITIONING', body: wrongEpochBody }, f.screenKey.publicKey, f.screenKeyId, LINK_TYP.peerSealed)
    const wrongEpoch = await f.message(wrongEpochBody, { typ: 'DRIVER_LOCATION', obs: wrongEpochAt, peerSealed: wrongEpochPeer })
    const rejected = await receipt((await deliver(f, wrongEpoch.token)).receipt)
    assert.equal(rejected.res, 'REJECTED')
    assert.equal(rejected.code, 'LINK_LOCATION_ASSIGNMENT_MISMATCH')

    await prisma.linkLocationLease.update({ where: { displayId: f.display.id }, data: { expiresAt: new Date(Date.now() - 1) } })
    assert.deepEqual((await call('GET', '/api/device/link/location', f.screenHeaders)).json().data, {
      state: 'UNAVAILABLE', reason: 'NO_FRESH_AUTHORIZED_LOCATION',
    })
    await purgeExpiredLinkLocations()
    assert.equal(await prisma.linkLocationLease.count({ where: { displayId: f.display.id } }), 0)

    await prisma.linkGrant.update({ where: { id: f.grant.grantId }, data: { locationAuthorizedUntil: new Date(Date.now() - 1) } })
    const expiredAt = Date.now()
    const expiredBody = { ...body, observedAt: new Date(expiredAt).toISOString(), sourceSequence: 44 }
    const expiredPeer = await seal({ purpose: 'SCREEN_POSITIONING', body: expiredBody }, f.screenKey.publicKey, f.screenKeyId, LINK_TYP.peerSealed)
    const expired = await f.message(expiredBody, { typ: 'DRIVER_LOCATION', obs: expiredAt, peerSealed: expiredPeer })
    const expiryReceipt = await receipt((await deliver(f, expired.token)).receipt)
    assert.equal(expiryReceipt.res, 'REJECTED')
    assert.equal(expiryReceipt.code, 'LINK_LOCATION_AUTHORIZATION_EXPIRED')
  })
  await t.test('foreign installation, foreign relay and ended assignment receive no deletion receipt', async () => {
    const f = await fixture(), other = await fixture(), event = await f.message()
    const headers = { ...f.headers, 'x-ooro-installation-id': `not-owned-${randomUUID()}` }
    assert.equal((await call('GET', '/api/driver/link/config', headers)).statusCode, 403)
    const wrong = await call('POST', '/api/device/link/messages', other.screenHeaders, { messages: [event.token] })
    assert.equal(wrong.json().data.results[0].receipt, null)
    await prisma.driverShift.update({ where: { id: f.shift.id }, data: { endedAt: new Date() } })
    assert.equal((await deliver(f, event.token)).receipt, null)
    assert.equal(await prisma.linkDelivery.count({ where: { producerKeyId: f.phoneKeyId } }), 0)
  })
  await t.test('producer event ids and boot sequences cannot be rebound to new content', async () => {
    const f = await fixture(), first = await f.message()
    await deliver(f, first.token)
    const changed = await f.message({ schemaVersion: 1, network: 'WIFI' }, { eid: first.envelope.eid })
    assert.equal((await deliver(f, changed.token)).code, 'LINK_EVENT_CONFLICT')
    const sequence = await f.message(undefined, { seq: first.envelope.seq, boot: first.envelope.boot })
    assert.equal((await deliver(f, sequence.token)).code, 'LINK_SEQUENCE_CONFLICT')
    assert.equal(await prisma.linkDelivery.count({ where: { producerKeyId: f.phoneKeyId } }), 1)
  })
  await t.test('key revocation cancels grants without deleting evidence', async () => {
    const f = await fixture(), first = await f.message()
    await deliver(f, first.token)
    assert.equal((await call('POST', `/api/driver/link/keys/${f.phoneKeyId}/revoke`, f.headers, {})).statusCode, 200)
    assert.ok((await prisma.linkGrant.findUniqueOrThrow({ where: { id: f.grant.grantId } })).revokedAt)
    assert.equal((await deliver(f, (await f.message()).token)).receipt, null)
    assert.equal(await prisma.linkDelivery.count({ where: { producerKeyId: f.phoneKeyId } }), 1)
  })
  await t.test('traffic caps refuse new events without silently evicting previous receipts', async () => {
    const f = await fixture(), first = await f.message()
    const accepted = await deliver(f, first.token)
    await prisma.linkGrant.update({ where: { id: f.grant.grantId }, data: { messageCount: 1000 } })
    assert.equal((await deliver(f, (await f.message()).token)).code, 'LINK_GRANT_FULL')
    assert.equal((await deliver(f, first.token)).receipt, accepted.receipt)
    assert.equal(await prisma.linkDelivery.count({ where: { producerKeyId: f.phoneKeyId } }), 1)
  })
  await t.test('uncompleted durable processing leases retry then recover with one receipt', async () => {
    const f = await fixture(), event = await f.message()
    const row = await prisma.linkDelivery.create({ data: { producerKeyId: f.phoneKeyId, eventId: event.envelope.eid, digest: contentDigest(event.envelope), grantId: f.grant.grantId, bootId: event.envelope.boot, sequence: BigInt(event.envelope.seq), status: 'PROCESSING', leaseToken: randomUUID(), leaseUntil: new Date(Date.now() + 30_000) } })
    await prisma.linkGrant.update({ where: { id: f.grant.grantId }, data: { messageCount: 1 } })
    assert.equal((await receipt((await deliver(f, event.token)).receipt)).res, 'RETRY')
    assert.equal((await prisma.linkDelivery.findUniqueOrThrow({ where: { id: row.id } })).receipt, null)
    await prisma.linkDelivery.update({ where: { id: row.id }, data: { leaseUntil: new Date(Date.now() - 1000) } })
    assert.equal((await receipt((await deliver(f, event.token, 'device')).receipt)).res, 'ACCEPTED')
    assert.equal(await prisma.linkDelivery.count({ where: { producerKeyId: f.phoneKeyId } }), 1)
    assert.equal((await prisma.linkGrant.findUniqueOrThrow({ where: { id: f.grant.grantId } })).messageCount, 1)
  })
  await t.test('unsupported private fields are rejected and diagnostics never expose sealed contents', async () => {
    const f = await fixture(), event = await f.message({ schemaVersion: 1, network: 'WIFI', latitude: 12, banking: 'synthetic-secret' })
    assert.equal((await receipt((await deliver(f, event.token)).receipt)).res, 'REJECTED')
    const admin = await prisma.user.create({ data: { role: 'OPERATIONS', accountStatus: 'ACTIVE' } })
    const finance = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } })
    for (const [who, expected] of [[admin, 200], [finance, 403]] as const) {
      const headers = { authorization: `Bearer ${(await issueTokens(who.id, who.role, undefined, { mfaVerifiedAt: new Date() })).accessToken}` }
      const view = await call('GET', '/api/admin/link?limit=1', headers)
      assert.equal(view.statusCode, expected)
      assert.ok(!view.body.includes('synthetic-secret'))
      assert.ok(!view.body.includes(event.envelope.sealed))
      assert.ok(!view.body.includes('publicSpki'))
    }
    const own = await call('GET', '/api/driver/link/status', f.headers)
    assert.equal(own.statusCode, 200)
    assert.ok(own.json().data.grants.every((grant: { driverId: string }) => grant.driverId === f.driver.id))
  })
  await t.test('an authenticated relay stores the original consented Pulse batch exactly once', async () => {
    process.env.OORO_PULSE_ENABLED = 'true'
    const f = await fixture()
    const since = new Date(Date.now() - 86_400_000)
    await prisma.driverConsentEvent.createMany({ data: CONSENT_PURPOSES.map(purpose => ({ driverId: f.driver.id, purpose, action: 'GRANTED', version: CONSENT_DOCUMENTS[purpose].version, locale: 'en', contentHash: consentHash(purpose, 'en'), source: 'DRIVER_APP', createdAt: since })) })
    await prisma.driverConsentEvent.create({ data: { driverId: f.driver.id, purpose: 'PULSE', action: 'GRANTED', version: 1, locale: 'en', contentHash: pulseConsentHash(pulseConfig()), source: 'DRIVER_APP', createdAt: since } })
    const duty = await prisma.dutySession.create({ data: { driverId: f.driver.id, driverDeviceId: f.device.id, vehicleId: f.vehicle.id, displayId: f.display.id, startedAt: f.shift.startedAt } })
    const batchId = randomUUID(), sampleId = randomUUID()
    const body = { schemaVersion: 1, batchId, producer: { id: f.device.installationId, type: 'DRIVER_PHONE' }, consentVersion: 1, dutySessionId: duty.id, shiftId: f.shift.id, samples: [{ eventId: sampleId, sequence: 0, signal: 'LOCATION', observedAt: new Date().toISOString(), latitude: 12, longitude: 77, accuracyM: 4 }] }
    const event = await f.message(body, { eid: batchId, typ: 'PULSE_BATCH' })
    const relayed = await deliver(f, event.token, 'device')
    assert.equal((await receipt(relayed.receipt)).res, 'ACCEPTED')
    assert.equal((await deliver(f, event.token)).receipt, relayed.receipt)
    const stored = await prisma.pulseSample.findMany({ where: { driverId: f.driver.id, eventId: sampleId } })
    assert.equal(stored.length, 1)
    assert.equal((await prisma.pulseBatch.findUniqueOrThrow({ where: { driverId_batchId: { driverId: f.driver.id, batchId } } })).via, 'RELAY')
    const pausedId = randomUUID()
    const paused = await f.message({ ...body, batchId: pausedId }, { eid: pausedId, typ: 'PULSE_BATCH' })
    delete process.env.OORO_PULSE_ENABLED
    assert.equal((await receipt((await deliver(f, paused.token, 'device')).receipt)).res, 'RETRY')
    process.env.OORO_PULSE_ENABLED = 'true'
    assert.equal((await receipt((await deliver(f, paused.token)).receipt)).res, 'ACCEPTED')
    const secondId = randomUUID()
    const second = await f.message({ ...body, batchId: secondId }, { eid: secondId, typ: 'PULSE_BATCH' })
    const withdrawal = await call('POST', '/api/driver/pulse/consent/withdraw', f.headers, {})
    assert.equal(withdrawal.statusCode, 200)
    const refused = await receipt((await deliver(f, second.token, 'device')).receipt)
    assert.equal(refused.res, 'REJECTED')
    assert.equal(refused.code, 'PULSE_CONSENT_REQUIRED')
    assert.equal(await prisma.pulseSample.count({ where: { driverId: f.driver.id } }), 0)
  })
  await t.test('a Screen OS Pulse batch keeps screen producer identity across Link relay', async () => {
    process.env.OORO_PULSE_ENABLED = 'true'
    const f = await fixture()
    const since = new Date(Date.now() - 86_400_000)
    await prisma.driverConsentEvent.createMany({ data: CONSENT_PURPOSES.map(purpose => ({ driverId: f.driver.id, purpose, action: 'GRANTED', version: CONSENT_DOCUMENTS[purpose].version, locale: 'en', contentHash: consentHash(purpose, 'en'), source: 'DRIVER_APP', createdAt: since })) })
    await prisma.driverConsentEvent.create({ data: { driverId: f.driver.id, purpose: 'PULSE', action: 'GRANTED', version: 1, locale: 'en', contentHash: pulseConsentHash(pulseConfig()), source: 'DRIVER_APP', createdAt: since } })
    const duty = await prisma.dutySession.create({ data: { driverId: f.driver.id, driverDeviceId: f.device.id, vehicleId: f.vehicle.id, displayId: f.display.id, startedAt: f.shift.startedAt } })
    const batchId = randomUUID(), sampleId = randomUUID()
    const body = { schemaVersion: 1, batchId, producer: { id: f.display.deviceId, type: 'SCREEN_NATIVE' }, consentVersion: 1, dutySessionId: duty.id, shiftId: f.shift.id, samples: [{ eventId: sampleId, sequence: 0, signal: 'LOCATION', observedAt: new Date().toISOString(), latitude: 12, longitude: 77, accuracyM: 4 }] }
    const sequence = 3, boot = randomUUID(), observedAt = Date.now()
    const sealed = await seal({ eid: batchId, kid: f.screenKeyId, typ: 'PULSE_BATCH', body }, sealing.publicKey, 'synthetic-sealing-key')
    const envelope: LinkEnvelope = { v: 1, eid: batchId, typ: 'PULSE_BATCH', obs: observedAt, exp: observedAt + 60_000, seq: sequence, boot, gid: f.grant.grantId, sealed }
    const token = await signJws(envelope, f.screenKey.privateKey, LINK_TYP.message, f.screenKeyId)
    const relayed = await deliver(f, token)
    assert.equal((await receipt(relayed.receipt)).res, 'ACCEPTED')
    const [sample, batch, pulseSession] = await Promise.all([
      prisma.pulseSample.findFirst({ where: { driverId: f.driver.id, eventId: sampleId } }),
      prisma.pulseBatch.findUniqueOrThrow({ where: { driverId_batchId: { driverId: f.driver.id, batchId } } }),
      prisma.pulseSession.findFirstOrThrow({ where: { dutySessionId: duty.id, shiftId: f.shift.id } }),
    ])
    assert.ok(sample)
    assert.equal(batch.via, 'RELAY')
    assert.equal(pulseSession.source, 'SCREEN')
    assert.equal((await deliver(f, token)).receipt, relayed.receipt)
    assert.equal(await prisma.pulseSample.count({ where: { driverId: f.driver.id, eventId: sampleId } }), 1)
    const invalidBatchId = randomUUID()
    const invalidBody = { ...body, batchId: invalidBatchId, samples: [{ eventId: randomUUID(), sequence: 1, signal: 'LOCATION', observedAt: new Date().toISOString(), latitude: 91, longitude: 77, accuracyM: 4 }] }
    const invalidSealed = await seal({ eid: invalidBatchId, kid: f.screenKeyId, typ: 'PULSE_BATCH', body: invalidBody }, sealing.publicKey, 'synthetic-sealing-key')
    const invalidEnvelope: LinkEnvelope = { v: 1, eid: invalidBatchId, typ: 'PULSE_BATCH', obs: Date.now(), exp: Date.now() + 60_000, seq: sequence + 1, boot, gid: f.grant.grantId, sealed: invalidSealed }
    const invalidToken = await signJws(invalidEnvelope, f.screenKey.privateKey, LINK_TYP.message, f.screenKeyId)
    const invalidReceipt = await receipt((await deliver(f, invalidToken)).receipt)
    assert.equal(invalidReceipt.res, 'REJECTED')
    assert.ok(invalidReceipt.code)
  })

  await t.test('a renewed screen credential keeps Link working, and unpairing ends it at once', async () => {
    const f = await fixture()
    const grants = (headers: Record<string, string>) => call('POST', '/api/device/link/grants/current', headers, { keyId: f.screenKeyId })
    await prisma.display.update({ where: { id: f.display.id }, data: { state: 'READY' } })
    assert.equal((await grants(f.screenHeaders)).statusCode, 200)
    const renewed = await call('POST', '/api/device/rotate-credential', f.screenHeaders)
    assert.equal(renewed.statusCode, 200, renewed.body)
    const next = { authorization: `Bearer ${renewed.json().data.deviceToken}` }
    const after = await grants(next)
    assert.equal(after.statusCode, 200, after.body)
    assert.equal(after.json().data.grants[0].grantId, f.grant.grantId, 'the key and its grant are unchanged')
    assert.ok((await deliver(f, (await f.message()).token)).receipt)
    assert.equal((await call('POST', '/api/device/unpair', next)).statusCode, 200)
    for (const headers of [f.screenHeaders, next]) assert.equal((await grants(headers)).statusCode, 401)
    const refused = await call('POST', '/api/driver/link/grants/current', f.headers, { keyId: f.phoneKeyId })
    assert.equal(refused.statusCode, 403, refused.body)
  })
})
