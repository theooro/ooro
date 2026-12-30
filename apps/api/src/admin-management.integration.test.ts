import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID, createHash } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'
import { createPasswordToken, hashPassword, passwordTokenHash } from './domain/admin-password-auth.js'
import { emailProvider } from './domain/transactional-email.js'

const enabled = process.env.OORO_ADMIN_AUTH_INTEGRATION_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('Phase 2: Super Admin directory, invitation, lifecycle and immediately revoked sessions', { skip: !enabled }, async () => {
  const unique = randomUUID()
  let accountSequence = 0
  const make = async (role: string) => {
    const index = accountSequence++
    return prisma.user.create({
    data: { phone: `phase2-${role}-${index}-${unique}`, email: `phase2-${role}-${index}-${unique}@example.test`, role, accountStatus: 'ACTIVE', passwordHash: await hashPassword('secure test password 123') },
  })
  }
  const primary = await make('SUPER_ADMIN')
  process.env.OORO_PRIMARY_OWNER_USER_ID = primary.id
  const secondary = await make('SUPER_ADMIN')
  const finance = await make('FINANCE')
  const support = await make('SUPPORT')
  // OTP for an administrator's phone must not return an administrator access token.
  const otpCode = '123456'
  // A real number, so it is the administrator check that refuses and not the format check.
  primary.phone = `+9196${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`
  await prisma.user.update({ where: { id: primary.id }, data: { phone: primary.phone } })
  await prisma.otpChallenge.create({ data: {
    phone: primary.phone!,
    codeHash: createHash('sha256').update(`${primary.phone}:${otpCode}`).digest('hex'),
    expiresAt: new Date(Date.now() + 120000),
  } })
  const otpAttempt = await app.inject({ method: 'POST', url: '/api/auth/verify-otp', payload: { phone: primary.phone!, code: otpCode } })
  assert.equal(otpAttempt.statusCode, 401, otpAttempt.body)
  assert.equal(await prisma.driver.count({ where: { userId: primary.id } }), 0)

  const adminToken = (await issueTokens(primary.id, primary.role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const secondaryToken = (await issueTokens(secondary.id, secondary.role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const financeToken = (await issueTokens(finance.id, finance.role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const supportToken = (await issueTokens(support.id, support.role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const auth = (token: string) => ({ authorization: `Bearer ${token}` })
  const listUrl = '/api/admin/users'
  assert.equal((await app.inject({ method: 'GET', url: listUrl })).statusCode, 401)
  for (const token of [financeToken, supportToken]) {
    const result = await app.inject({ method: 'GET', url: listUrl, headers: auth(token) })
    assert.equal(result.statusCode, 403)
    assert.equal(result.json().data, null)
  }
  const listed = await app.inject({ method: 'GET', url: listUrl, headers: auth(adminToken) })
  assert.equal(listed.statusCode, 200, listed.body)
  assert.equal(listed.body.includes('passwordHash'), false)
  assert.equal(listed.body.includes('passwordResetTokenHash'), false)
  assert.equal(listed.body.includes('refreshTokenHash'), false)

  // Verify the public invitation redemption with an explicitly known disposable token.
  const token = createPasswordToken()
  const invited = await prisma.adminInvitation.create({ data: {
    email: `invited-${unique}@example.test`, name: 'Invited Test Operator', role: 'OPERATIONS',
    tokenHash: passwordTokenHash(token), expiresAt: new Date(Date.now() + 3600000), createdById: primary.id,
  } })
  const payload = { token, phone: `+919${String(Date.now()).slice(-9)}`, password: 'correct horse battery staple' }
  // First use creates the account; an exact retry safely returns that account.
  const accepted = await app.inject({ method: 'POST', url: '/api/auth/admin/accept-invitation', payload })
  assert.equal(accepted.statusCode, 200, accepted.body)
  const replay = await app.inject({ method: 'POST', url: '/api/auth/admin/accept-invitation', payload })
  assert.equal(replay.statusCode, 200, replay.body)
  assert.equal(replay.json().data.alreadyAccepted, true)
  assert.equal(replay.json().data.user.id, accepted.json().data.user.id)
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/admin/accept-invitation', payload: { ...payload, phone: '+919' + String(Date.now()).slice(-8) + '9' } })).statusCode, 400)
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/admin/accept-invitation', payload: { ...payload, password: 'different secure password 456' } })).statusCode, 400)
  const invitation = await prisma.adminInvitation.findUniqueOrThrow({ where: { id: invited.id } })
  assert.ok(invitation.acceptedAt)
  const acceptedUser = await prisma.user.findUniqueOrThrow({ where: { email: invited.email } })
  assert.equal(acceptedUser.role, 'OPERATIONS')

  const expiredToken = createPasswordToken()
  await prisma.adminInvitation.create({ data: {
    email: `expired-${unique}@example.test`, name: 'Expired', role: 'SUPPORT',
    tokenHash: passwordTokenHash(expiredToken), expiresAt: new Date(Date.now() - 1000), createdById: primary.id,
  } })
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/admin/accept-invitation',
    payload: { token: expiredToken, phone: '+919' + String(Date.now()).slice(-8) + '1', password: 'correct horse battery staple' } })).statusCode, 400)


  // Concurrent redemption must produce exactly one account and one successful result.
  const concurrentToken = createPasswordToken()
  const concurrentEmail = `concurrent-${unique}@example.test`
  await prisma.adminInvitation.create({ data: {
    email: concurrentEmail, name: 'Concurrent Operator', role: 'OPERATIONS',
    tokenHash: passwordTokenHash(concurrentToken), expiresAt: new Date(Date.now() + 3600000), createdById: primary.id,
  } })
  const concurrentPayload = { token: concurrentToken, phone: '+919' + String(Date.now()).slice(-8) + '3', password: 'correct horse battery staple' }
  const concurrentResults = await Promise.all(Array.from({ length: 2 }, () => app.inject({
    method: 'POST', url: '/api/auth/admin/accept-invitation', payload: concurrentPayload,
  })))
  assert.deepEqual(concurrentResults.map(result => result.statusCode).sort(), [200, 200])
  assert.equal(await prisma.user.count({ where: { email: concurrentEmail } }), 1)
  assert.equal(concurrentResults[0].json().data.user.id, concurrentResults[1].json().data.user.id)

  // A stubbed delivery failure must not leave an active invitation behind.
  const originalSend = emailProvider.send
  const failedEmail = `send-failed-${unique}@example.test`
  emailProvider.send = async () => { throw new Error('Synthetic delivery failure') }
  try {
    const response = await app.inject({
      method: 'POST', url: '/api/admin/users/invitations', headers: auth(adminToken),
      payload: { name: 'Failed Delivery', email: failedEmail, role: 'SUPPORT' },
    })
    assert.equal(response.statusCode, 502, response.body)
    assert.equal(response.body.includes('Synthetic delivery failure'), false)
    const rows = await prisma.adminInvitation.findMany({ where: { email: failedEmail } })
    assert.equal(rows.length, 1)
    assert.ok(rows[0].revokedAt)
    assert.equal(rows[0].acceptedAt, null)
  } finally {
    emailProvider.send = originalSend
  }

  // Never disable the final active Super Admin.
  const stopSecondary = await app.inject({ method: 'PATCH', url: `/api/admin/users/${secondary.id}`,
    headers: auth(adminToken), payload: { accountStatus: 'SUSPENDED', reason: 'Test suspension' } })
  assert.equal(stopSecondary.statusCode, 200, stopSecondary.body)
  const stopPrimary = await app.inject({ method: 'PATCH', url: `/api/admin/users/${primary.id}`,
    headers: auth(adminToken), payload: { accountStatus: 'SUSPENDED', reason: 'Test suspension' } })
  assert.equal(stopPrimary.statusCode, 403)

  // Revoking sessions invalidates an already-issued admin access token.
  const revoke = await app.inject({ method: 'POST', url: `/api/admin/users/${finance.id}/revoke-sessions`, headers: auth(adminToken), payload: { reason: 'Test revoke' } })
  assert.equal(revoke.statusCode, 200, revoke.body)
  assert.equal((await app.inject({ method: 'GET', url: '/api/auth/session', headers: auth(financeToken) })).statusCode, 401)

  // Suspension also invalidates the old access token without deleting account history.
  assert.equal((await app.inject({ method: 'GET', url: '/api/auth/session', headers: auth(secondaryToken) })).statusCode, 401)
})
