import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { contentDigest, driverLocationBodySchema, envelopeSchema, linkServerKeys, parseDeviceKey, seal, signJws, unseal, verifyJws } from './link-protocol.js'

const pair = () => generateKeyPairSync('ec', { namedCurve: 'P-256' })
const spki = (key: ReturnType<typeof pair>['publicKey']) => key.export({ type: 'spki', format: 'der' }).toString('base64')
const jwk = (key: ReturnType<typeof pair>['privateKey']) => JSON.stringify(key.export({ format: 'jwk' }))

test('only P-256 public keys are accepted as device keys', () => {
  assert.ok(parseDeviceKey(spki(pair().publicKey)))
  const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  for (const bad of [p384, rsa, 'AAAA', '']) assert.equal(parseDeviceKey(bad), null)
})

test('a signature verifies only for its key, type and exact bytes', async () => {
  const origin = pair(), other = pair()
  const token = await signJws({ a: 1 }, origin.privateKey, 'ooro-link-msg+jws', 'kid-1')
  assert.deepEqual(await verifyJws(token, origin.publicKey, 'ooro-link-msg+jws'), { a: 1 })
  await assert.rejects(verifyJws(token, other.publicKey, 'ooro-link-msg+jws'))
  await assert.rejects(verifyJws(token, origin.publicKey, 'ooro-link-receipt+jws'), 'a message must not pass as a receipt')
  const [header, , signature] = token.split('.')
  await assert.rejects(verifyJws(`${header}.${Buffer.from('{"a":2}').toString('base64url')}.${signature}`, origin.publicKey, 'ooro-link-msg+jws'))
  const unsigned = `${Buffer.from('{"alg":"none","typ":"ooro-link-msg+jws"}').toString('base64url')}.${token.split('.')[1]}.`
  await assert.rejects(verifyJws(unsigned, origin.publicKey, 'ooro-link-msg+jws'))
})

test('sealed payloads open only with the backend key and detect tampering', async () => {
  const signing = pair(), sealing = pair()
  const keys = await linkServerKeys(jwk(signing.privateKey), jwk(sealing.privateKey))
  const sealed = await seal({ secret: 'value' }, keys.sealing.publicKey, keys.sealing.kid)
  assert.ok(!Buffer.from(sealed.split('.')[3]!, 'base64url').toString().includes('value'))
  assert.deepEqual(await unseal(sealed, keys.sealing.privateKey), { secret: 'value' })
  await assert.rejects(unseal(sealed, pair().privateKey))
  const parts = sealed.split('.')
  parts[3] = (parts[3]![0] === 'A' ? 'B' : 'A') + parts[3]!.slice(1)
  await assert.rejects(unseal(parts.join('.'), keys.sealing.privateKey))
})

test('server keys must be two distinct P-256 private keys', async () => {
  const one = jwk(pair().privateKey)
  await assert.rejects(linkServerKeys(one, one))
  await assert.rejects(linkServerKeys(one, '{}'))
  await assert.rejects(linkServerKeys('', ''))
})

test('the content digest ignores the grant and signature but covers what was observed', () => {
  const base = { v: 1 as const, eid: randomUUID(), typ: 'HEARTBEAT', obs: 1, exp: 2, seq: 3, boot: randomUUID(), gid: null, sealed: 'a.b.c.d.e' }
  assert.equal(contentDigest(base), contentDigest({ ...base, gid: randomUUID(), exp: 99 }))
  for (const change of [{ obs: 2 }, { seq: 4 }, { sealed: 'a.b.c.d.f' }, { typ: 'PULSE_BATCH' }, { eid: randomUUID() }, { boot: randomUUID() }])
    assert.notEqual(contentDigest(base), contentDigest({ ...base, ...change }))
  assert.equal(envelopeSchema.safeParse({ ...base, extra: 1 }).success, false, 'unknown fields are refused')
  assert.notEqual(contentDigest(base), contentDigest({ ...base, peerSealed: 'a.b.c.d.e' }), 'peer ciphertext is covered by idempotency')
})

test('driver location payloads validate coordinate and provenance boundaries', () => {
  const valid = {
    schemaVersion: 1, producer: { id: 'installation-1234', type: 'DRIVER_PHONE' },
    driverId: randomUUID(), installationId: 'installation-1234', displayId: randomUUID(),
    shiftId: randomUUID(), assignmentEpoch: randomUUID(), observedAt: '2026-12-31T10:00:00.000Z',
    latitude: 12.9716, longitude: 77.5946, accuracyM: 18, speedMps: 3.5, bearingDegrees: 182,
    source: 'FUSED_HIGH_ACCURACY', sourceSequence: 0,
  }
  assert.equal(driverLocationBodySchema.safeParse(valid).success, true)
  for (const invalid of [
    { ...valid, latitude: 91 }, { ...valid, longitude: 181 }, { ...valid, accuracyM: 5_001 },
    { ...valid, speedMps: -1 }, { ...valid, bearingDegrees: 360 }, { ...valid, source: 'SCREEN_GNSS' },
    { ...valid, installationId: 'other-installation' }, { ...valid, unexpected: 'field' },
  ]) assert.equal(driverLocationBodySchema.safeParse(invalid).success, false)
})
