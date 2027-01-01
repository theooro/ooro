import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'
import { DEVICE_TOKEN_GRACE_MS, DEVICE_TOKEN_TTL_MS, deviceForTokenHash } from './domain/device-credential.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

async function managed() {
  const screenToken = randomUUID()
  const display = await prisma.display.create({ data: { deviceId: `managed-${screenToken}`, name: 'Synthetic managed screen', deviceTokenHash: hashSecret(screenToken), state: 'READY', pairingStatus: 'PAIRED' } })
  const headers = (bearer: string) => ({ authorization: `Bearer ${bearer}` })
  const enrolled = await app.inject({ method: 'POST', url: '/api/deviceos/enroll', headers: headers(screenToken), payload: {} })
  assert.equal(enrolled.statusCode, 200, enrolled.body)
  const { managedDeviceId, deviceToken } = enrolled.json().data as { managedDeviceId: string; deviceToken: string }
  const works = async (bearer: string) => (await app.inject({ url: '/api/deviceos/commands', headers: headers(bearer) })).statusCode === 200
  const renew = async (bearer: string, requestId = randomUUID()) => {
    const response = await app.inject({ method: 'POST', url: '/api/deviceos/rotate-credential', headers: headers(bearer), payload: { requestId } })
    return { status: response.statusCode, token: response.json().data?.deviceToken as string, code: response.json().error?.code as string, data: response.json().data }
  }
  const credential = (bearer: string) => prisma.deviceCredential.findUniqueOrThrow({ where: { tokenHash: hashSecret(bearer) } })
  return { display, screenToken, managedDeviceId, token: deviceToken, headers, works, renew, credential }
}

test('both services carry the same credential rules', async () => {
  const copy = new URL('../../deviceos-api/src/domain/device-credential.ts', import.meta.url)
  assert.equal(await readFile(copy, 'utf8'), await readFile(new URL('./domain/device-credential.ts', import.meta.url), 'utf8'))
})

test('a renewed management credential takes over on first use, and a lost answer costs nothing', { skip: !enabled }, async () => {
  const f = await managed()
  const lost = await f.renew(f.token)
  assert.equal(lost.data.displayId, f.display.id)
  assert.equal((await f.credential(f.token)).expiresAt, null, 'the device may not have received the new one')
  const next = (await f.renew(f.token)).token
  assert.equal(await f.works(lost.token), false, 'an unused one is replaced')
  assert.deepEqual(await Promise.all([f.works(next), f.works(next), f.works(next)]), [true, true, true])
  const [old, current] = [await f.credential(f.token), await f.credential(next)]
  assert.ok(Math.abs(+old.expiresAt! - Date.now() - DEVICE_TOKEN_GRACE_MS) < 30_000)
  assert.ok(Math.abs(+current.expiresAt! - Date.now() - DEVICE_TOKEN_TTL_MS) < 30_000)
  assert.equal(await f.works(f.token), true, 'requests already under way still finish')
  assert.equal((await f.renew(f.token)).code, 'CREDENTIAL_RENEWAL_REFUSED', 'a replaced one cannot obtain another')
  await assert.rejects(deviceForTokenHash(prisma, hashSecret(f.token), new Date(Date.now() + DEVICE_TOKEN_GRACE_MS + 1000)))
  await assert.rejects(deviceForTokenHash(prisma, hashSecret(next), new Date(Date.now() + DEVICE_TOKEN_TTL_MS + 1000)))
})

test('a repeated request and simultaneous renewals leave one usable successor', { skip: !enabled }, async () => {
  const f = await managed()
  const requestId = randomUUID()
  assert.equal((await f.renew(f.token, requestId)).status, 200)
  assert.equal((await f.renew(f.token, requestId)).code, 'DEVICE_REQUEST_REPLAYED')
  const issued = await Promise.all([1, 2, 3, 4].map(() => f.renew(f.token)))
  assert.deepEqual(issued.map(item => item.status), [200, 200, 200, 200])
  const unused = await prisma.deviceCredential.findMany({ where: { managedDeviceId: f.managedDeviceId, revokedAt: null, lastUsedAt: null } })
  assert.equal(unused.length, 1)
  // First use and another renewal at once: never both in force, never neither.
  const waiting = issued.find(item => hashSecret(item.token) === unused[0]!.tokenHash)!.token
  const [used, renewed] = await Promise.all([f.works(waiting), f.renew(f.token)])
  assert.notEqual(used, renewed.status === 200)
  assert.equal(await f.works(used ? waiting : renewed.token), true)
})

test('revoking, unpairing and enrolling again end the current, waiting and replaced credential', { skip: !enabled }, async () => {
  const admin = await prisma.user.create({ data: { email: `managed-${randomUUID()}@example.test`, role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const operator = { authorization: `Bearer ${(await issueTokens(admin.id, admin.role, undefined, { mfaVerifiedAt: new Date() })).accessToken}` }
  const ends: Array<(f: Awaited<ReturnType<typeof managed>>) => Promise<{ statusCode: number; body: string }>> = [
    f => app.inject({ method: 'POST', url: `/api/admin/deviceos/devices/${f.managedDeviceId}/revoke`, headers: operator, payload: {} }),
    f => app.inject({ method: 'POST', url: `/api/admin/deviceos/devices/${f.managedDeviceId}/rotate-credential`, headers: operator, payload: {} }),
    f => app.inject({ method: 'POST', url: '/api/device/unpair', headers: f.headers(f.screenToken) }),
    f => app.inject({ method: 'POST', url: '/api/deviceos/enroll', headers: f.headers(f.screenToken), payload: {} }),
  ]
  for (const end of ends) {
    const f = await managed()
    const current = (await f.renew(f.token)).token
    assert.equal(await f.works(current), true)
    const waiting = (await f.renew(current)).token
    const ended = await end(f)
    assert.equal(ended.statusCode, 200, ended.body)
    assert.deepEqual([await f.works(f.token), await f.works(current), await f.works(waiting)], [false, false, false])
  }
})
