import assert from 'node:assert/strict'
import test from 'node:test'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_COMMERCIAL_POLICY_TESTS === 'true' && /^postgresql:\/\/[^@]+@127\.0\.0\.1:56510\/ooro_test_continuation(?:\?|$)/.test(process.env.DATABASE_URL ?? '')
test.after(async () => { await app.close(); await prisma.$disconnect() })

test('web mutation freshness is backend-authenticated and survives refresh without being renewed', { skip: !enabled }, async () => {
  const admin = await prisma.user.create({ data: { role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const tokens = await issueTokens(admin.id, admin.role, undefined, { mfaVerifiedAt: new Date() })
  const session = async (token: string) => (await app.inject({ url: '/api/auth/session', headers: { authorization: `Bearer ${token}` } })).json().data
  assert.equal((await session(tokens.accessToken)).mfaFresh, true)
  await prisma.session.updateMany({ where: { userId: admin.id }, data: { mfaVerifiedAt: new Date(Date.now() - 11 * 60_000) } })
  assert.equal((await session(tokens.accessToken)).mfaFresh, false)
  const refreshed = await app.inject({ method: 'POST', url: '/api/auth/refresh', payload: { refreshToken: tokens.refreshToken } })
  assert.equal(refreshed.statusCode, 200, refreshed.body)
  assert.equal((await session(refreshed.json().data.accessToken)).mfaFresh, false)
  await prisma.session.updateMany({ where: { userId: admin.id }, data: { revokedAt: new Date() } })
  assert.equal((await app.inject({ url: '/api/auth/session', headers: { authorization: `Bearer ${tokens.accessToken}` } })).statusCode, 401)
})
