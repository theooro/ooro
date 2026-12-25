import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { SignJWT } from 'jose'
import { config } from './config.js'

/** Mints the access token the main API issues: bound to a database session by `sid`. */
async function tokenFor(userId: string, role: string, session: { mfaVerifiedAt?: Date | null; revokedAt?: Date } | null) {
  const row = session && await prisma.session.create({ data: { userId, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000), ...session } })
  return new SignJWT({ role, ...(row ? { sid: row.id } : {}) }).setProtectedHeader({ alg: 'HS256' }).setSubject(userId).setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(config.jwtSecret))
}

const databaseUrl = process.env.DATABASE_URL ?? ''
const enabled = process.env.OORO_DEVICEOS_APPLICATIONS_INTEGRATION_TESTS === 'true'
  && /@127\.0\.0\.1:55432\/ooro_test(?:\?|$)/.test(databaseUrl)

test('DeviceOS service applications GET is authorized and returns an empty registry', { skip: !enabled }, async () => {
  const superAdmin = await prisma.user.create({ data: { phone: `deviceos-apps-super-${randomUUID()}`, role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const driver = await prisma.user.create({ data: { phone: `deviceos-apps-driver-${randomUUID()}`, role: 'DRIVER', accountStatus: 'ACTIVE' } })
  const superAdminToken = await tokenFor(superAdmin.id, superAdmin.role, { mfaVerifiedAt: new Date() })
  const driverToken = await tokenFor(driver.id, driver.role, {})

  try {
    const anonymous = await app.inject({ method: 'GET', url: '/api/admin/deviceos/applications' })
    assert.equal(anonymous.statusCode, 401, anonymous.body)

    const forbidden = await app.inject({ method: 'GET', url: '/api/admin/deviceos/applications', headers: { authorization: `Bearer ${driverToken}` } })
    assert.equal(forbidden.statusCode, 403, forbidden.body)

    const response = await app.inject({ method: 'GET', url: '/api/admin/deviceos/applications', headers: { authorization: `Bearer ${superAdminToken}` } })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().data, [])

    const list = (token: string) => app.inject({ method: 'GET', url: '/api/admin/deviceos/applications', headers: { authorization: `Bearer ${token}` } })
    for (const [label, session] of [['no session', null], ['no second factor', {}], ['revoked', { mfaVerifiedAt: new Date(), revokedAt: new Date() }]] as const) {
      const refused = await list(await tokenFor(superAdmin.id, superAdmin.role, session))
      assert.equal(refused.statusCode, 401, `${label}: ${refused.body}`)
    }

    const staleToken = await tokenFor(superAdmin.id, superAdmin.role, { mfaVerifiedAt: new Date(Date.now() - 11 * 60_000) })
    assert.equal((await list(staleToken)).statusCode, 200)
    const write = (token: string) => app.inject({ method: 'POST', url: `/api/admin/deviceos/deployments/${randomUUID()}/pause`, headers: { authorization: `Bearer ${token}` }, payload: { reason: 'test' } })
    const stale = await write(staleToken)
    assert.equal(stale.statusCode, 403, stale.body)
    assert.equal(stale.json().error.code, 'MFA_REAUTH_REQUIRED')
    const fresh = await write(superAdminToken)
    assert.ok(![401, 403].includes(fresh.statusCode), fresh.body)
  } finally {
    await app.close()
    await prisma.$disconnect()
  }
})
