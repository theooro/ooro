import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { SignJWT } from 'jose'
import { app } from './server.js'

test('privileged DeviceOS mutations reject unauthenticated HTTP callers', async () => {
  const paths = [
    ['/api/admin/deviceos/applications', { packageName: 'com.example.test', displayName: 'Test' }],
    [`/api/admin/deviceos/applications/${randomUUID()}/allowlist`, { allowed: true }],
    [`/api/admin/deviceos/applications/${randomUUID()}/releases`, { apkBase64: 'not-used' }],
    [`/api/admin/deviceos/releases/${randomUUID()}/approve`, {}],
    ['/api/admin/deviceos/deployments', {}],
    [`/api/admin/deviceos/deployments/${randomUUID()}/pause`, { reason: 'test' }],
    [`/api/admin/deviceos/deployments/${randomUUID()}/resume`, {}],
  ] as const

  for (const [url, payload] of paths) {
    const response = await app.inject({ method: 'POST', url, payload })
    assert.equal(response.statusCode, 401, `${url} must reject missing credentials`)
  }
  await app.close()
})

// Same broken-session table as the main API: a token it rejects must not work here.
const database = process.env.OORO_ADMIN_AUTH_INTEGRATION_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('DeviceOS rejects the same sessions the main API rejects', { skip: !database }, async () => {
  const { authenticate } = await import('./http.js')
  const { prisma } = await import('./prisma.js')
  const { config } = await import('./config.js')
  const key = new TextEncoder().encode(config.jwtSecret)
  const attempt = async (role: string, session: Record<string, unknown> | null) => {
    const id = randomUUID()
    const user = await prisma.user.create({ data: { phone: `dos-${id}`, role, accountStatus: 'ACTIVE' } })
    const row = session && await prisma.session.create({ data: { userId: user.id, refreshTokenHash: id, expiresAt: new Date(Date.now() + 60_000), mfaVerifiedAt: new Date(), ...session } })
    const token = await new SignJWT({ role, ...(row ? { sid: row.id } : {}) }).setProtectedHeader({ alg: 'HS256' }).setSubject(user.id).setIssuedAt().setExpirationTime('5m').sign(key)
    return authenticate({ headers: { authorization: `Bearer ${token}` } } as never).then(() => true, () => false)
  }
  assert.equal(await attempt('SUPER_ADMIN', {}), true)
  assert.equal(await attempt('DRIVER', { mfaVerifiedAt: null }), true)
  for (const role of ['SUPER_ADMIN', 'OPERATIONS', 'HR']) {
    assert.equal(await attempt(role, { revokedAt: new Date() }), false, `${role} revoked`)
    assert.equal(await attempt(role, { expiresAt: new Date(Date.now() - 1) }), false, `${role} expired`)
    assert.equal(await attempt(role, { mfaVerifiedAt: null }), false, `${role} without MFA`)
    assert.equal(await attempt(role, null), false, `${role} without a session`)
  }
  assert.equal(await attempt('DRIVER', { revokedAt: new Date() }), false, 'driver revoked')
  assert.equal(await attempt('DRIVER', { expiresAt: new Date(Date.now() - 1) }), false, 'driver expired')
  await prisma.$disconnect()
})
