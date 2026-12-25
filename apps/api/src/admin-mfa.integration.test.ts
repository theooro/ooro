import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashPassword } from './domain/admin-password-auth.js'
import { totpCode } from './domain/totp.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_ADMIN_AUTH_INTEGRATION_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')
const password = 'correct horse battery staple'
const stepNow = () => Math.floor(Date.now() / 30_000)

async function call(url: string, payload?: unknown, token?: string, method: 'GET' | 'POST' = payload === undefined ? 'GET' : 'POST') {
  const reply = await app.inject({ method, url, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {}, remoteAddress: `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.1` })
  const body = reply.json()
  return { status: reply.statusCode, data: body.data, code: body.error?.code as string | undefined }
}
async function admin(role = 'SUPER_ADMIN') {
  const id = randomUUID()
  return prisma.user.create({ data: { phone: `mfa-${id}`, email: `mfa-${id}@example.test`, passwordHash: await hashPassword(password), role, accountStatus: 'ACTIVE' } })
}
const login = (email: string) => call('/api/auth/admin/login', { email, password })
async function enrol(email: string) {
  const first = await login(email)
  const done = await call('/api/auth/admin/mfa/verify', { challengeToken: first.data.challengeToken, code: totpCode(first.data.secret, stepNow() - 1) })
  assert.equal(done.status, 200)
  return { secret: first.data.secret as string, ...done.data } as { secret: string; accessToken: string; refreshToken: string; recoveryCodes: string[] }
}

test.after(async () => { await app.close(); await prisma.$disconnect() })

test('an existing administrator is taken through enrolment, never straight to a session', { skip: !enabled }, async () => {
  const user = await admin()
  const first = await login(user.email!)
  assert.equal(first.status, 200)
  assert.equal(first.data.accessToken, undefined)
  assert.equal(first.data.enrollmentRequired, true)
  assert.match(first.data.otpauthUri, /^otpauth:\/\/totp\//)

  const wrong = await call('/api/auth/admin/mfa/verify', { challengeToken: first.data.challengeToken, code: '000000' })
  assert.equal(wrong.status, 401)

  const done = await call('/api/auth/admin/mfa/verify', { challengeToken: first.data.challengeToken, code: totpCode(first.data.secret, stepNow()) })
  assert.equal(done.status, 200)
  assert.equal(done.data.recoveryCodes.length, 10)
  assert.equal((await call('/api/auth/session', undefined, done.data.accessToken)).status, 200)

  const stored = await prisma.adminMfa.findUniqueOrThrow({ where: { userId: user.id } })
  assert.ok(stored.enabledAt)
  assert.ok(!stored.secretCiphertext.includes(first.data.secret))
  const codes = await prisma.adminRecoveryCode.findMany({ where: { userId: user.id } })
  assert.ok(codes.every((row) => !done.data.recoveryCodes.includes(row.codeHash)))
  assert.equal(await prisma.auditLog.count({ where: { entityId: user.id, action: 'ADMIN_MFA_ENROLLED' } }), 1)
  assert.equal(await prisma.auditLog.count({ where: { entityId: user.id, action: 'ADMIN_MFA_FAILED' } }), 1)
})

test('a used code, a used challenge and an expired challenge are all refused', { skip: !enabled }, async () => {
  const user = await admin()
  const { secret } = await enrol(user.email!)
  const code = totpCode(secret, stepNow())

  const second = await login(user.email!)
  assert.equal(second.data.mfaRequired, true)
  assert.equal(second.data.secret, undefined)
  assert.equal((await call('/api/auth/admin/mfa/verify', { challengeToken: second.data.challengeToken, code })).status, 200)
  assert.equal((await call('/api/auth/admin/mfa/verify', { challengeToken: second.data.challengeToken, code: totpCode(secret, stepNow() + 1) })).status, 401)
  const third = await login(user.email!)
  assert.equal((await call('/api/auth/admin/mfa/verify', { challengeToken: third.data.challengeToken, code })).status, 401)

  await prisma.adminMfaChallenge.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1) } })
  assert.equal((await call('/api/auth/admin/mfa/verify', { challengeToken: third.data.challengeToken, code: totpCode(secret, stepNow() + 1) })).status, 401)
})

test('a recovery code signs in exactly once', { skip: !enabled }, async () => {
  const user = await admin()
  const { recoveryCodes } = await enrol(user.email!)
  const verify = async () => call('/api/auth/admin/mfa/verify', { challengeToken: (await login(user.email!)).data.challengeToken, code: recoveryCodes[0] })
  assert.equal((await verify()).status, 200)
  assert.equal((await verify()).status, 401)
  assert.equal(await prisma.auditLog.count({ where: { entityId: user.id, action: 'ADMIN_MFA_RECOVERY_USED' } }), 1)
})

test('repeated wrong codes are rate limited across fresh challenges', { skip: !enabled }, async () => {
  const user = await admin()
  const { secret } = await enrol(user.email!)
  const statuses: number[] = []
  for (let attempt = 0; attempt < 8; attempt++) {
    const challenge = (await login(user.email!)).data.challengeToken
    statuses.push((await call('/api/auth/admin/mfa/verify', { challengeToken: challenge, code: '000000' })).status)
  }
  assert.equal(statuses.at(-1), 429)
  const challenge = (await login(user.email!)).data.challengeToken
  assert.equal((await call('/api/auth/admin/mfa/verify', { challengeToken: challenge, code: totpCode(secret, stepNow()) })).status, 429)
})

test('an admin session without MFA is rejected everywhere, including refresh and phone OTP sessions', { skip: !enabled }, async () => {
  const user = await admin()
  const legacy = await issueTokens(user.id, user.role)
  assert.equal((await call('/api/auth/session', undefined, legacy.accessToken)).status, 401)
  assert.equal((await call('/api/admin/users', undefined, legacy.accessToken)).status, 401)
  assert.equal((await call('/api/auth/refresh', { refreshToken: legacy.refreshToken })).status, 401)
})

test('refresh keeps the original MFA time and sensitive actions need it to be recent', { skip: !enabled }, async () => {
  const user = await admin()
  const target = await admin('SUPPORT')
  const session = await enrol(user.email!)
  const old = new Date(Date.now() - 11 * 60_000)
  await prisma.session.updateMany({ where: { userId: user.id }, data: { mfaVerifiedAt: old } })
  const refreshed = await call('/api/auth/refresh', { refreshToken: session.refreshToken })
  assert.equal(refreshed.status, 200)
  const token = refreshed.data.accessToken as string
  assert.equal((await prisma.session.findFirstOrThrow({ where: { userId: user.id, revokedAt: null } })).mfaVerifiedAt?.getTime(), old.getTime())

  assert.equal((await call('/api/admin/users', undefined, token)).status, 200)
  const revoke = () => call(`/api/admin/users/${target.id}/revoke-sessions`, {}, token)
  const blocked = await revoke()
  assert.deepEqual([blocked.status, blocked.code], [403, 'MFA_REAUTH_REQUIRED'])
  assert.equal((await call('/api/auth/admin/mfa/step-up', { code: '000000' }, token)).status, 401)
  assert.equal((await call('/api/auth/admin/mfa/step-up', { code: totpCode(session.secret, stepNow()) }, token)).status, 200)
  assert.equal((await revoke()).status, 200)
})

test('a Super Admin can reset another administrator, who must then enrol again', { skip: !enabled }, async () => {
  const boss = await enrol((await admin()).email!)
  const user = await admin('OPERATIONS')
  const victim = await enrol(user.email!)
  const reset = await call(`/api/admin/users/${user.id}/mfa-reset`, {}, boss.accessToken)
  assert.equal(reset.status, 200)
  assert.equal((await call('/api/auth/session', undefined, victim.accessToken)).status, 401)
  assert.equal((await login(user.email!)).data.enrollmentRequired, true)
  assert.equal(await prisma.adminRecoveryCode.count({ where: { userId: user.id } }), 0)
  assert.equal(await prisma.auditLog.count({ where: { entityId: user.id, action: 'ADMIN_MFA_RESET' } }), 1)

  const self = (await prisma.session.findFirstOrThrow({ where: { revokedAt: null, user: { role: 'SUPER_ADMIN' } }, orderBy: { createdAt: 'desc' } })).userId
  assert.equal((await call(`/api/admin/users/${self}/mfa-reset`, {}, boss.accessToken)).status, 409)
  const lowly = await enrol((await admin('ADMIN')).email!)
  assert.equal((await call(`/api/admin/users/${user.id}/mfa-reset`, {}, lowly.accessToken)).status, 403)
})

test('administrator sign-in fails closed when the MFA key is missing', { skip: !enabled }, async () => {
  const user = await admin()
  const key = process.env.ADMIN_MFA_ENCRYPTION_KEY
  delete process.env.ADMIN_MFA_ENCRYPTION_KEY
  process.env.NODE_ENV = 'production'
  try {
    const result = await login(user.email!)
    assert.deepEqual([result.status, result.code], [503, 'MFA_NOT_CONFIGURED'])
  } finally {
    process.env.NODE_ENV = 'test'
    if (key) process.env.ADMIN_MFA_ENCRYPTION_KEY = key
  }
})
