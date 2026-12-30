import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto'
import { app } from './server.js'
import { prisma as db } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'
import { consentHash } from './domain/driver-consent.js'
import { contentDigest, LINK_LIMITS, LINK_TYP, parseDeviceKey, seal, signJws, verifyJws, type LinkEnvelope } from './domain/link-protocol.js'
import { registerLinkHandler, unregisterLinkHandler, type LinkDelivery } from './link-handlers.js'

const enabled = process.env.OORO_LINK_TESTS === 'true'
const suite = { skip: !enabled }
const ec = () => generateKeyPairSync('ec', { namedCurve: 'P-256' })
const jwk = (key: KeyObject) => JSON.stringify(key.export({ format: 'jwk' }))
const spki = (key: KeyObject) => key.export({ type: 'spki', format: 'der' }).toString('base64')
process.env.OORO_LINK_ENABLED = 'true'
process.env.OORO_LINK_SIGNING_KEY = jwk(ec().privateKey)
process.env.OORO_LINK_SEALING_KEY = jwk(ec().privateKey)
after(async () => { if (enabled) await db.$disconnect() })

type Kind = 'SCREEN' | 'DRIVER'
type Side = { kind: Kind; path: 'device' | 'driver'; ownerId: string; token: string; keys: ReturnType<typeof ec>; kid: string }

async function send(token: string | null, url: string, payload?: object, method: 'GET' | 'POST' | 'PATCH' = payload ? 'POST' : 'GET') {
  const res = await app.inject({ url, method, headers: token ? { authorization: 'Bearer ' + token } : {}, payload })
  return { status: res.statusCode, data: res.json().data, error: res.json().error }
}
async function call(token: string | null, url: string, payload?: object, status = 200, method?: 'GET' | 'POST' | 'PATCH') {
  const res = await send(token, url, payload, method)
  assert.equal(res.status, status, url + ' ' + JSON.stringify(res.error))
  return res.data
}
async function admin(role: 'ADMIN' | 'FINANCE' | 'SUPPORT' = 'ADMIN') {
  const user = await db.user.create({ data: { role, accountStatus: 'ACTIVE' } })
  return (await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken
}
let serverKeys: { signing: KeyObject; sealing: KeyObject; sealingKid: string }

async function proof(side: { kind: Kind; ownerId: string; keys: ReturnType<typeof ec> }, overrides: object = {}) {
  return signJws({ ownerKind: side.kind, ownerId: side.ownerId, publicKey: spki(side.keys.publicKey), iat: Math.floor(Date.now() / 1000), ...overrides }, side.keys.privateKey, LINK_TYP.key, 'registration')
}
async function register(kind: Kind, ownerId: string, token: string): Promise<Side> {
  const side = { kind, path: kind === 'SCREEN' ? 'device' as const : 'driver' as const, ownerId, token, keys: ec() }
  const data = await call(token, `/api/v1/link/${side.path}/keys`, { publicKey: spki(side.keys.publicKey), proof: await proof(side) })
  serverKeys = { signing: parseDeviceKey(data.serverSigningKey)!, sealing: parseDeviceKey(data.sealingKey)!, sealingKid: data.sealingKid }
  return { ...side, kid: data.keyId }
}

/** An approved driver on duty on a paired screen, with both Link keys registered. */
async function pair() {
  const driver = await db.driver.create({ data: { onboardingStatus: 'APPROVED', user: { create: { accountStatus: 'ACTIVE' } } } })
  const vehicle = await db.vehicle.create({ data: { driverId: driver.id, type: 'AUTO', registrationNumber: randomUUID(), manufacturer: 'A', model: 'B', status: 'ACTIVE' } })
  await db.driverConsentEvent.createMany({ data: (['LOCATION', 'DATA_PROCESSING'] as const).map(purpose => ({ driverId: driver.id, purpose, version: 1, locale: 'en', contentHash: consentHash(purpose, 'en'), action: 'GRANTED', source: 'TEST' })) })
  const driverToken = (await issueTokens(driver.userId, 'DRIVER', driver.id)).accessToken
  const deviceToken = randomUUID()
  const display = await db.display.create({ data: { deviceId: randomUUID(), name: 'link test', state: 'READY', vehicleId: vehicle.id, deviceTokenHash: hashSecret(deviceToken) } })
  const access = await db.driverAccess.create({ data: { driverId: driver.id, vehicleId: vehicle.id, displayId: display.id } })
  const shift = await call(driverToken, '/api/v1/driver/switch', { accessId: access.id, expectedShiftId: null })
  const screen = await register('SCREEN', display.id, deviceToken)
  const phone = await register('DRIVER', driver.id, driverToken)
  return { driver: phone, screen, shiftId: shift.id as string, accessId: access.id, displayId: display.id }
}
type Pair = Awaited<ReturnType<typeof pair>>
const grantFor = async (p: Pair) => (await call(p.driver.token, '/api/v1/link/driver/grant', { shiftId: p.shiftId })) as { grantId: string; grant: string; expiresAt: string }

const beat = { appVersion: '1.0.0', batteryLevel: 80, queueDepth: 3 }
async function message(from: Side, gid: string | null, options: { body?: unknown; typ?: string; obs?: number; exp?: number; eid?: string; sealedKid?: string; signWith?: KeyObject } = {}) {
  const eid = options.eid ?? randomUUID(), typ = options.typ ?? 'HEARTBEAT', obs = options.obs ?? Date.now()
  const sealed = await seal({ eid, kid: options.sealedKid ?? from.kid, typ, body: options.body ?? beat }, serverKeys.sealing, serverKeys.sealingKid)
  const envelope: LinkEnvelope = { v: 1, eid, typ, obs, exp: options.exp ?? obs + 600_000, seq: 1, boot: randomUUID(), gid, sealed }
  const jws = await signJws(envelope, options.signWith ?? from.keys.privateKey, LINK_TYP.message, from.kid)
  return { jws, envelope, sign: (change: Partial<LinkEnvelope>) => signJws({ ...envelope, ...change }, from.keys.privateKey, LINK_TYP.message, from.kid) }
}
type Result = { eventId: string | null; result: string; code: string | null; receipt: string | null }
const upload = async (by: Side, ...messages: string[]) => (await call(by.token, `/api/v1/link/${by.path}/messages`, { messages })).results as Result[]
const one = async (by: Side, jws: string) => (await upload(by, jws))[0]!
/** What the origin must check before it deletes anything. */
async function receipt(result: Result, m: Awaited<ReturnType<typeof message>>, from: Side) {
  const body = await verifyJws(result.receipt!, serverKeys.signing, LINK_TYP.receipt) as { eid: string; src: string; dig: string; res: string; code: string | null; path: string }
  assert.equal(body.eid, m.envelope.eid)
  assert.equal(body.src, from.kid)
  assert.equal(body.dig, contentDigest(m.envelope))
  return body
}
const stored = (from: Side, eventId: string) => db.linkMessage.findUnique({ where: { producerKind_producerId_eventId: { producerKind: from.kind, producerId: from.ownerId, eventId } } })
const beats = (displayId: string) => db.displayHeartbeat.count({ where: { displayId } })

test('every Link route is absent unless the flag is on', suite, async () => {
  const p = await pair()
  process.env.OORO_LINK_ENABLED = 'false'
  try {
    for (const url of ['/api/v1/link/device/keys', '/api/v1/link/device/grant', '/api/v1/link/device/messages']) await call(p.screen.token, url, {}, 404)
    for (const url of ['/api/v1/link/driver/keys', '/api/v1/link/driver/grant', '/api/v1/link/driver/messages']) await call(p.driver.token, url, {}, 404)
    await call(await admin(), '/api/admin/v1/link', undefined, 404)
  } finally { process.env.OORO_LINK_ENABLED = 'true' }
})

test('routes require the right credential', suite, async () => {
  const p = await pair()
  await call(null, '/api/v1/link/device/messages', { messages: ['x'] }, 401)
  await call(p.driver.token, '/api/v1/link/device/messages', { messages: ['x'] }, 401)
  await call(p.screen.token, '/api/v1/link/driver/messages', { messages: ['x'] }, 401)
})

test('key registration needs proof of possession and never shares a key between owners', suite, async () => {
  const p = await pair()
  const url = '/api/v1/link/device/keys'
  const fresh = { kind: 'SCREEN' as const, ownerId: p.displayId, keys: ec() }
  await call(p.screen.token, url, { publicKey: spki(fresh.keys.publicKey), proof: await proof({ ...fresh, keys: ec() }) }, 422)
  await call(p.screen.token, url, { publicKey: spki(fresh.keys.publicKey), proof: await proof(fresh, { ownerId: randomUUID() }) }, 422)
  await call(p.screen.token, url, { publicKey: spki(fresh.keys.publicKey), proof: await proof(fresh, { iat: 1 }) }, 422)
  await call(p.screen.token, url, { publicKey: spki(p.driver.keys.publicKey), proof: await proof({ ...fresh, keys: p.driver.keys }) }, 409)
  // Rotation retires the previous key and its grants.
  const { grantId } = await grantFor(p)
  const next = await register('SCREEN', p.displayId, p.screen.token)
  assert.notEqual(next.kid, p.screen.kid)
  assert.equal(await db.linkDeviceKey.count({ where: { ownerId: p.displayId, revokedAt: null } }), 1)
  const m = await message(p.screen, grantId)
  assert.equal((await one(p.driver, m.jws)).code, 'KEY_REVOKED')
  await call(p.screen.token, url, { publicKey: spki(p.screen.keys.publicKey), proof: await proof(p.screen) }, 409)
})

test('a grant binds one screen, one driver and the current shift for at most an hour', suite, async () => {
  const p = await pair(), other = await pair()
  const data = await grantFor(p)
  const grant = await verifyJws(data.grant, serverKeys.signing, LINK_TYP.grant) as Record<string, any>
  assert.equal(grant.gid, data.grantId)
  assert.equal(grant.asg, p.shiftId)
  assert.equal(grant.dsp, p.displayId)
  assert.equal(grant.drv, p.driver.ownerId)
  assert.deepEqual([grant.scr.kid, grant.scr.key, grant.drk.kid], [p.screen.kid, spki(p.screen.keys.publicKey), p.driver.kid])
  assert.ok(grant.exp - grant.iat <= 3600 && grant.exp > grant.iat)
  assert.deepEqual(grant.kinds, ['HEARTBEAT'])
  await call(other.driver.token, '/api/v1/link/driver/grant', { shiftId: p.shiftId }, 409)
  const fromScreen = await call(p.screen.token, '/api/v1/link/device/grant', {})
  assert.equal((await verifyJws(fromScreen.grant, serverKeys.signing, LINK_TYP.grant) as any).asg, p.shiftId)
  await call(p.driver.token, '/api/v1/driver/switch', { accessId: p.accessId, expectedShiftId: p.shiftId, offDuty: true })
  await call(p.screen.token, '/api/v1/link/device/grant', {}, 409)
})

test('a relayed screen heartbeat is verified, receipted and recorded without renewing anything', suite, async () => {
  const p = await pair()
  const { grantId } = await grantFor(p)
  const obs = Date.now() - 60_000
  const m = await message(p.screen, grantId, { obs })
  const before = await db.display.findUniqueOrThrow({ where: { id: p.displayId } })
  const result = await one(p.driver, m.jws)
  assert.equal(result.result, 'ACCEPTED')
  assert.deepEqual((await receipt(result, m, p.screen)).path, 'RELAY')
  const rows = await db.displayHeartbeat.findMany({ where: { displayId: p.displayId } })
  assert.equal(rows.length, 1)
  assert.equal(rows[0]!.occurredAt.getTime(), obs)
  assert.equal(rows[0]!.receivedAt.getTime(), obs, 'the origin time is preserved, so a late relay cannot look fresh')
  assert.equal(rows[0]!.networkType, 'OORO_LINK_RELAY')
  const afterwards = await db.display.findUniqueOrThrow({ where: { id: p.displayId } })
  assert.deepEqual(afterwards, before, 'relayed contact must not touch lastHeartbeatAt, state or playback')
  const contact = await db.linkContact.findUniqueOrThrow({ where: { producerKind_producerId: { producerKind: 'SCREEN', producerId: p.displayId } } })
  assert.equal(contact.lastRelayedAt!.getTime(), obs)
  assert.equal(contact.queueDepth, 3)
  const [fromDriver] = await upload(p.screen, (await message(p.driver, grantId)).jws)
  assert.equal(fromDriver!.result, 'ACCEPTED', 'the screen relays for the driver too')
})

test('direct and relayed copies, concurrently or after a lost response, take effect once', suite, async () => {
  const p = await pair()
  const { grantId } = await grantFor(p)
  const m = await message(p.screen, grantId)
  const [direct, relayed] = await Promise.all([one(p.screen, m.jws), one(p.driver, m.jws)])
  assert.equal(direct.result, 'ACCEPTED')
  assert.equal(relayed.result, 'ACCEPTED')
  assert.equal(direct.receipt, relayed.receipt)
  assert.equal(await beats(p.displayId), 1)
  const row = (await stored(p.screen, m.envelope.eid))!
  assert.ok(row.directSeenAt && row.relaySeenAt)
  // The response was lost and the grant has since expired: the origin still gets its receipt.
  await db.linkGrant.update({ where: { id: grantId }, data: { expiresAt: new Date(Date.now() - 1000) } })
  assert.equal((await one(p.driver, m.jws)).receipt, direct.receipt)
  assert.equal((await one(p.screen, m.jws)).receipt, direct.receipt)
  assert.equal(await beats(p.displayId), 1)
  // Reusing the event id for different content is refused and changes nothing.
  const reused = await message(p.screen, grantId, { eid: m.envelope.eid, body: { batteryLevel: 1 } })
  const conflict = await one(p.screen, reused.jws)
  assert.equal(conflict.code, 'CONFLICT')
  assert.equal((await receipt(conflict, reused, p.screen)).res, 'REJECTED')
  assert.equal((await stored(p.screen, m.envelope.eid))!.outcome, 'ACCEPTED')
})

test('a wrong peer cannot relay, and learns nothing that would delete the message', suite, async () => {
  const p = await pair(), near = await pair()
  const { grantId } = await grantFor(p), theirs = await grantFor(near)
  const m = await message(p.screen, grantId)
  for (const by of [near.driver, near.screen]) {
    const result = await one(by, m.jws)
    assert.deepEqual([result.result, result.code, result.receipt], ['RETRY', 'WRONG_PEER', null])
  }
  // The neighbour cannot attach it to its own grant either.
  assert.equal((await one(near.driver, await m.sign({ gid: theirs.grantId }))).code, 'WRONG_PEER')
  assert.equal((await one(near.driver, (await message(p.screen, null)).jws)).code, 'WRONG_PEER')
  assert.equal(await beats(p.displayId), 0)
  assert.equal(await stored(p.screen, m.envelope.eid), null)
})

test('forged, tampered and re-attributed messages are refused', suite, async () => {
  const p = await pair()
  const { grantId } = await grantFor(p)
  const forged = await message(p.screen, grantId, { signWith: p.driver.keys.privateKey })
  assert.deepEqual(await one(p.driver, forged.jws), { eventId: null, result: 'RETRY', code: 'BAD_SIGNATURE', receipt: null })
  const genuine = await message(p.screen, grantId)
  const [header, , signature] = genuine.jws.split('.')
  const altered = Buffer.from(JSON.stringify({ ...genuine.envelope, obs: genuine.envelope.obs + 1 })).toString('base64url')
  assert.equal((await one(p.driver, `${header}.${altered}.${signature}`)).code, 'BAD_SIGNATURE')
  // The relay signs the sealed blob it cannot read as if it were its own.
  const stolen: LinkEnvelope = { ...genuine.envelope }
  const restamped = await signJws(stolen, p.driver.keys.privateKey, LINK_TYP.message, p.driver.kid)
  const rejected = await one(p.driver, restamped)
  assert.equal(rejected.code, 'UNSEAL_FAILED')
  assert.equal(await beats(p.displayId), 0)
  assert.equal((await one(p.driver, 'not-a-jws')).code, 'BAD_ENVELOPE')
  assert.equal((await one(p.driver, genuine.jws)).result, 'ACCEPTED', 'none of that blocked the genuine message')
  // A receipt the backend did not sign never verifies.
  const fake = await signJws({ eid: genuine.envelope.eid, res: 'ACCEPTED' }, p.driver.keys.privateKey, LINK_TYP.receipt, 'x')
  await assert.rejects(verifyJws(fake, serverKeys.signing, LINK_TYP.receipt))
})

test('expired and revoked grants keep the message queued until a new grant carries it', suite, async () => {
  const p = await pair()
  const first = await grantFor(p)
  await db.linkGrant.update({ where: { id: first.grantId }, data: { expiresAt: new Date(Date.now() - 1000) } })
  const m = await message(p.screen, first.grantId)
  const late = await one(p.driver, m.jws)
  assert.deepEqual([late.result, late.code], ['RETRY', 'GRANT_EXPIRED'])
  assert.equal((await receipt(late, m, p.screen)).res, 'RETRY')
  const second = await grantFor(p)
  await call(p.screen.token, '/api/v1/link/device/grant/revoke', { grantId: second.grantId })
  assert.equal((await one(p.driver, await m.sign({ gid: second.grantId }))).code, 'GRANT_REVOKED')
  assert.equal(await stored(p.screen, m.envelope.eid), null)
  const third = await grantFor(p)
  assert.equal((await one(p.driver, await m.sign({ gid: third.grantId }))).result, 'ACCEPTED')
})

test('reassignment, shift change and unpairing end a session in progress', suite, async () => {
  const ops = await admin()
  for (const change of ['offDuty', 'reassign', 'unpair', 'suspend'] as const) {
    const p = await pair()
    const { grantId } = await grantFor(p)
    assert.equal((await one(p.driver, (await message(p.screen, grantId)).jws)).result, 'ACCEPTED')
    if (change === 'offDuty') await call(p.driver.token, '/api/v1/driver/switch', { accessId: p.accessId, expectedShiftId: p.shiftId, offDuty: true })
    if (change === 'reassign') await call(ops, `/api/admin/displays/${p.displayId}/assignment`, { vehicleId: null }, 200, 'PATCH')
    if (change === 'unpair') await call(p.screen.token, '/api/device/unpair', {})
    if (change === 'suspend') await db.driver.update({ where: { id: p.driver.ownerId }, data: { onboardingStatus: 'SUSPENDED' } })
    const m = await message(p.screen, grantId)
    const res = await send(p.driver.token, '/api/v1/link/driver/messages', { messages: [m.jws] })
    if (res.status === 200) assert.deepEqual([res.data.results[0].result, res.data.results[0].code], ['RETRY', 'GRANT_REVOKED'], change)
    else assert.equal(res.status, 403, change)
    assert.equal(await beats(p.displayId), 1, change)
    assert.ok((await db.linkGrant.findUniqueOrThrow({ where: { id: grantId } })).revokedAt || res.status === 403, change)
  }
})

test('a screen whose player is offline or loading can still use Link', suite, async () => {
  for (const state of ['OFFLINE_PLAYBACK', 'LOADING', 'DEGRADED']) {
    const p = await pair()
    await db.display.update({ where: { id: p.displayId }, data: { state } })
    const { grantId } = await grantFor(p)
    assert.equal((await one(p.driver, (await message(p.screen, grantId)).jws)).result, 'ACCEPTED', state)
  }
})

test('stale, future-dated and pre-shift messages are not applied', suite, async () => {
  const p = await pair()
  const { grantId } = await grantFor(p)
  const cases = [
    { options: { obs: Date.now() - 3600_000, exp: Date.now() + 3600_000 }, by: p.screen, result: 'REJECTED', code: 'EXPIRED' },
    { options: { exp: Date.now() - 1 }, by: p.screen, result: 'REJECTED', code: 'EXPIRED' },
    { options: { obs: Date.now() + 3600_000, exp: Date.now() + 7200_000 }, by: p.screen, result: 'REJECTED', code: 'CLOCK_UNTRUSTED' },
    { options: { obs: Date.now() - 8 * 60_000 }, by: p.driver, result: 'RETRY', code: 'OLD_SHIFT' },
  ]
  for (const c of cases) {
    const m = await message(p.screen, grantId, c.options)
    const result = await one(c.by, m.jws)
    assert.deepEqual([result.result, result.code], [c.result, c.code])
    assert.equal((await receipt(result, m, p.screen)).res, c.result)
  }
  assert.equal(await beats(p.displayId), 0)
})

test('only allowed message types and fields are accepted', suite, async () => {
  const p = await pair()
  const { grantId } = await grantFor(p)
  const refused = async (options: Parameters<typeof message>[2], code: string, result = 'REJECTED') => {
    const r = await one(p.driver, (await message(p.screen, grantId, options)).jws)
    assert.deepEqual([r.result, r.code], [result, code])
  }
  for (const typ of ['KYC_DOCUMENT', 'PAYMENT', 'PROOF_OF_PLAY', 'APK']) await refused({ typ }, 'TYPE_NOT_ALLOWED')
  await refused({ body: { ...beat, latitude: 12.9, longitude: 77.5 } }, 'BAD_PAYLOAD')
  await refused({ body: { ...beat, password: 'x' } }, 'BAD_PAYLOAD')
  await refused({ typ: 'PULSE_BATCH' }, 'TYPE_UNAVAILABLE', 'RETRY')
  assert.equal(await beats(p.displayId), 0)
})

test('a registered Pulse handler is called once with the origin, and its failures are retried', suite, async () => {
  const p = await pair()
  const seen: Omit<LinkDelivery, 'tx'>[] = []
  let failing = true
  registerLinkHandler('PULSE_BATCH', {
    producers: ['DRIVER', 'SCREEN'], ttlSeconds: 86_400,
    async handle({ tx: _tx, ...delivery }) {
      if (failing) throw new Error('database is away')
      seen.push(delivery)
      return { accepted: true }
    },
  })
  try {
    const { grantId } = await grantFor(p)
    const m = await message(p.driver, grantId, { typ: 'PULSE_BATCH', body: { samples: [1] } })
    const first = await one(p.screen, m.jws)
    assert.deepEqual([first.result, first.code], ['RETRY', 'INTERNAL'])
    assert.equal(await stored(p.driver, m.envelope.eid), null)
    failing = false
    assert.equal((await one(p.screen, m.jws)).result, 'ACCEPTED')
    assert.equal((await one(p.driver, m.jws)).result, 'ACCEPTED')
    assert.equal(seen.length, 1)
    assert.deepEqual(seen[0]!.principal, { kind: 'DRIVER', driverId: p.driver.ownerId, shiftId: p.shiftId })
    assert.deepEqual([seen[0]!.path, seen[0]!.body], ['RELAY', { samples: [1] }])
  } finally { unregisterLinkHandler('PULSE_BATCH') }
})

test('size, batch, per-grant and request-rate bounds hold', suite, async () => {
  const p = await pair()
  const { grantId } = await grantFor(p)
  const url = '/api/v1/link/driver/messages'
  await call(p.driver.token, url, { messages: [] }, 422)
  await call(p.driver.token, url, { messages: Array(LINK_LIMITS.maxBatch + 1).fill('x') }, 422)
  assert.equal((await one(p.driver, 'x'.repeat(LINK_LIMITS.maxEventBytes + 1))).code, 'TOO_LARGE')
  assert.equal((await send(p.driver.token, url, { messages: ['x'.repeat(2_000_000)] })).status, 413)
  await db.linkGrant.update({ where: { id: grantId }, data: { relayedMessages: LINK_LIMITS.maxGrantMessages } })
  const full = await one(p.driver, (await message(p.screen, grantId)).jws)
  assert.deepEqual([full.result, full.code], ['RETRY', 'GRANT_QUOTA'])
  let limited = 0
  for (let i = 0; i < LINK_LIMITS.requestsPerMinute + 5; i++) limited = (await send(p.driver.token, url, { messages: ['x'] })).status
  assert.equal(limited, 429)
})

test('the Link page has its own permission and shows contact, outages and rejections only', suite, async () => {
  const p = await pair()
  const { grantId } = await grantFor(p)
  await one(p.driver, (await message(p.screen, grantId)).jws)
  await one(p.driver, (await message(p.screen, grantId, { typ: 'APK' })).jws)
  for (const role of ['FINANCE', 'SUPPORT'] as const) await call(await admin(role), '/api/admin/v1/link', undefined, 403)
  await call(p.driver.token, '/api/admin/v1/link', undefined, 403)
  const ops = await admin()
  const data = await call(ops, '/api/admin/v1/link')
  const row = data.pairs.find((item: any) => item.displayId === p.displayId)
  assert.equal(row.grant.id, grantId)
  assert.ok(row.screen.lastRelayedAt && row.driver.lastDirectAt)
  assert.equal(row.screen.lastDirectAt, null)
  assert.equal(row.status, 'RELAYING')
  assert.ok(data.rejects.some((item: any) => item.reason === 'TYPE_NOT_ALLOWED' && item.count >= 1))
  assert.doesNotMatch(JSON.stringify(data), /latitude|longitude|phone|publicKey|deviceTokenHash|credential/i)
  await db.linkContact.updateMany({ where: { producerId: { in: [p.displayId, p.driver.ownerId] } }, data: { lastRelayedAt: new Date(Date.now() - 3600_000), lastDirectAt: new Date(Date.now() - 3600_000) } })
  await db.displayHeartbeat.deleteMany({ where: { displayId: p.displayId } })
  assert.equal((await call(ops, '/api/admin/v1/link')).pairs.find((item: any) => item.displayId === p.displayId).status, 'OUTAGE')
  await call(ops, '/api/admin/v1/link', { action: 'REVOKE_GRANT', id: grantId, reason: 'lost phone' })
  assert.equal((await one(p.driver, (await message(p.screen, grantId)).jws)).code, 'GRANT_REVOKED')
  await call(ops, '/api/admin/v1/link', { action: 'REVOKE_KEY', id: p.screen.kid, reason: 'board replaced' })
  assert.equal((await one(p.screen, (await message(p.screen, null)).jws)).code, 'KEY_REVOKED')
  assert.equal(await db.auditLog.count({ where: { action: { startsWith: 'LINK_' }, entityId: { in: [grantId, p.screen.kid] } } }), 2)
})
