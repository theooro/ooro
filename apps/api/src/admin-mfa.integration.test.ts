import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashPassword } from './domain/admin-password-auth.js'
import { totpCode } from './domain/totp.js'
import { issueTokens } from './http.js'
import { resetAdminMfa } from './domain/admin-mfa.js'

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
/** What the operator CLI or another Super Admin hands to the new administrator. */
const approve = async (email: string) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { email } })
  return (await resetAdminMfa(user.id, { userId: null, role: 'OPERATOR_CLI' }, 'test')).enrollmentCode
}
const unlock = (challengeToken: string, enrollmentCode: string) => call('/api/auth/admin/mfa/enroll', { challengeToken, enrollmentCode })
async function enrol(email: string, signIn = login) {
  // The code below is one step old, so do not start just before a step boundary.
  const left = 30_000 - (Date.now() % 30_000)
  if (left < 3_000) await new Promise((resolve) => setTimeout(resolve, left + 50))
  const enrollmentCode = await approve(email)
  const { challengeToken } = (await signIn(email)).data
  const { secret } = (await unlock(challengeToken, enrollmentCode)).data
  const done = await call('/api/auth/admin/mfa/verify', { challengeToken, code: totpCode(secret, stepNow() - 1) })
  assert.equal(done.status, 200)
  return { secret, ...done.data } as { secret: string; accessToken: string; refreshToken: string; recoveryCodes: string[] }
}

test.after(async () => { await app.close(); await prisma.$disconnect() })

test('a password alone cannot enrol an authenticator', { skip: !enabled }, async () => {
  const user = await admin()
  const first = await login(user.email!)
  assert.equal(first.status, 200)
  assert.equal(first.data.accessToken, undefined)
  assert.equal(first.data.enrollmentRequired, true)
  assert.equal(first.data.secret, undefined)
  assert.equal(first.data.otpauthUri, undefined)
  assert.equal(await prisma.adminMfa.count({ where: { userId: user.id } }), 0)
  assert.equal((await unlock(first.data.challengeToken, 'AAAAAAAAAAAAAAAA')).status, 401)
  assert.equal((await call('/api/auth/admin/mfa/verify', { challengeToken: first.data.challengeToken, code: '000000' })).status, 401)
})

test('an issued enrolment code unlocks one enrolment, for one account, until it expires', { skip: !enabled }, async () => {
  const user = await admin()
  const other = await admin()
  const enrollmentCode = await approve(user.email!)
  assert.equal((await unlock((await login(other.email!)).data.challengeToken, enrollmentCode)).status, 401)

  const { challengeToken } = (await login(user.email!)).data
  const unlocked = await unlock(challengeToken, enrollmentCode)
  assert.equal(unlocked.status, 200)
  assert.match(unlocked.data.otpauthUri, /^otpauth:\/\/totp\//)
  // Another sign-in cannot finish an enrolment it did not unlock.
  const intruder = (await login(user.email!)).data.challengeToken
  assert.equal((await call('/api/auth/admin/mfa/verify', { challengeToken: intruder, code: totpCode(unlocked.data.secret, stepNow()) })).status, 401)

  const done = await call('/api/auth/admin/mfa/verify', { challengeToken, code: totpCode(unlocked.data.secret, stepNow()) })
  assert.equal(done.status, 200)
  assert.equal(done.data.recoveryCodes.length, 10)
  assert.equal((await call('/api/auth/session', undefined, done.data.accessToken)).status, 200)
  assert.equal((await unlock((await login(user.email!)).data.challengeToken, enrollmentCode)).status, 401)

  const stored = await prisma.adminMfa.findUniqueOrThrow({ where: { userId: user.id } })
  assert.ok(stored.enabledAt)
  assert.ok(!stored.secretCiphertext.includes(unlocked.data.secret))
  const codes = await prisma.adminRecoveryCode.findMany({ where: { userId: user.id } })
  assert.ok(codes.every((row) => !done.data.recoveryCodes.includes(row.codeHash)))
  assert.equal(await prisma.auditLog.count({ where: { entityId: user.id, action: 'ADMIN_MFA_ENROLLED' } }), 1)

  const late = await admin()
  const expired = await approve(late.email!)
  await prisma.adminMfaEnrollment.update({ where: { userId: late.id }, data: { expiresAt: new Date(Date.now() - 1) } })
  assert.equal((await unlock((await login(late.email!)).data.challengeToken, expired)).status, 401)
})

test('HR accounts need a second factor too', { skip: !enabled }, async () => {
  const user = await admin('HR')
  await prisma.hiringHrGrant.create({ data: { userId: user.id, previousRole: 'SUPPORT', grantedById: (await admin()).id } })
  const hrLogin = (email: string) => call('/api/auth/hr/login', { email, password })
  const first = await hrLogin(user.email!)
  assert.equal(first.data.accessToken, undefined)
  assert.equal(first.data.enrollmentRequired, true)
  const legacy = await issueTokens(user.id, 'HR')
  assert.equal((await call('/api/auth/hr/session', undefined, legacy.accessToken)).status, 401)
  assert.equal((await call('/api/auth/refresh', { refreshToken: legacy.refreshToken })).status, 401)

  const session = await enrol(user.email!, hrLogin)
  assert.equal((await call('/api/auth/hr/session', undefined, session.accessToken)).status, 200)
  await prisma.session.updateMany({ where: { userId: user.id }, data: { mfaVerifiedAt: new Date(Date.now() - 11 * 60_000) } })
  const remove = await app.inject({ method: 'DELETE', url: `/api/hr/applications/${randomUUID()}`, headers: { authorization: `Bearer ${session.accessToken}` } })
  assert.equal(remove.json().error.code, 'MFA_REAUTH_REQUIRED')
  assert.equal((await call('/api/auth/admin/mfa/step-up', { code: totpCode(session.secret, stepNow()) }, session.accessToken)).status, 200)
})

test('revoked, expired and suspended sessions stop working at once', { skip: !enabled }, async () => {
  for (const broken of [{ revokedAt: new Date() }, { expiresAt: new Date(Date.now() - 1) }, { mfaVerifiedAt: null }]) {
    const user = await admin()
    const session = await enrol(user.email!)
    await prisma.session.updateMany({ where: { userId: user.id }, data: broken })
    assert.equal((await call('/api/auth/session', undefined, session.accessToken)).status, 401, JSON.stringify(broken))
    assert.equal((await call('/api/auth/refresh', { refreshToken: session.refreshToken })).status, 401, JSON.stringify(broken))
  }
  const user = await admin()
  const session = await enrol(user.email!)
  await prisma.user.update({ where: { id: user.id }, data: { accountStatus: 'SUSPENDED' } })
  assert.equal((await call('/api/auth/session', undefined, session.accessToken)).status, 403)
  assert.equal((await call('/api/auth/refresh', { refreshToken: session.refreshToken })).status, 401)
  assert.equal((await login(user.email!)).status, 401)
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
  process.env.OORO_PRIMARY_OWNER_USER_ID = user.id
  const revoke = () => call(`/api/admin/users/${target.id}/revoke-sessions`, { reason: 'Test revoke' }, token)
  const blocked = await revoke()
  assert.deepEqual([blocked.status, blocked.code], [403, 'MFA_REAUTH_REQUIRED'])
  assert.equal((await call('/api/auth/admin/mfa/step-up', { code: '000000' }, token)).status, 401)
  assert.equal((await call('/api/auth/admin/mfa/step-up', { code: totpCode(session.secret, stepNow()) }, token)).status, 200)
  assert.equal((await revoke()).status, 200)
})

test('a Super Admin can reset another administrator, who must then enrol again', { skip: !enabled }, async () => {
  const bossUser = await admin()
  process.env.OORO_PRIMARY_OWNER_USER_ID = bossUser.id
  const boss = await enrol(bossUser.email!)
  const user = await admin('OPERATIONS')
  const victim = await enrol(user.email!)
  const reset = await call(`/api/admin/users/${user.id}/mfa-reset`, { reason: 'Lost phone' }, boss.accessToken)
  assert.equal(reset.status, 200)
  assert.equal((await call('/api/auth/session', undefined, victim.accessToken)).status, 401)
  const again = (await login(user.email!)).data
  assert.equal(again.enrollmentRequired, true)
  assert.equal((await unlock(again.challengeToken, reset.data.enrollmentCode)).status, 200)
  assert.equal(await prisma.adminRecoveryCode.count({ where: { userId: user.id } }), 0)
  assert.equal(await prisma.auditLog.count({ where: { entityId: user.id, action: 'ADMIN_MFA_RESET', actorId: { not: null } } }), 1)

  await enrol((await admin()).email!) // another Super Admin signing in must not change who "self" is
  assert.equal((await call(`/api/admin/users/${bossUser.id}/mfa-reset`, { reason: 'Lost phone' }, boss.accessToken)).status, 409)
  const lowly = await enrol((await admin('ADMIN')).email!)
  assert.equal((await call(`/api/admin/users/${user.id}/mfa-reset`, { reason: 'Lost phone' }, lowly.accessToken)).status, 403)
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

// Every write that needs an administrator or HR role is listed here, so adding
// a route forces a decision about whether it needs a fresh authenticator code.
const routine = [
  'POST /api/admin/assets', 'PATCH /api/admin/assets/:code', 'POST /api/admin/assets/:code/documents/upload-intent', 'POST /api/admin/assets/:code/documents/complete',
  'POST /api/admin/layout-studio', 'PUT /api/admin/layout-studio/:layoutId/draft', 'POST /api/admin/layout-studio/:layoutId/validate',
  'POST /api/admin/orders/:orderNumber/create-campaign', 'POST /api/admin/screen-groups', 'POST /api/admin/v1/passenger',
  'POST /api/admin/hiring/jobs', 'PATCH /api/admin/hiring/jobs/:id', 'POST /api/admin/hiring/jobs/:id/:action', 'PATCH /api/hr/applications/:id',
  'POST /api/admin/partners/submissions/:submissionId/review', 'POST /api/admin/partners/submissions/:submissionId/link-campaign', 'POST /api/admin/partners/webhooks/deliver-due',
  // Support, safety and roadside case handling: status, assignee and note only, audited. No money, access or device control.
  'POST /api/admin/support/cases',
  // A one-use ticket for the read-only live view: same device:read permission as the screen list, changes nothing.
  'POST /api/admin/live-tracking/ticket',
]
const sensitive = [
  'POST /api/admin/finance/reconciliation-flags/scan',
  'POST /api/admin/finance/compensation/plans', 'POST /api/admin/finance/compensation/plans/:id/approve', 'POST /api/admin/finance/compensation/assignments', 'POST /api/admin/finance/accrue', 'POST /api/admin/finance/refunds/:id/:decision', 'POST /api/admin/finance/payments/:id/:decision', 'POST /api/admin/finance/compensation/assignments/:id/approve', 'POST /api/admin/finance/earnings', 'POST /api/admin/finance/campaigns/:campaignId/payment',
  'PATCH /api/admin/users/:id', 'DELETE /api/admin/users/:id', 'POST /api/admin/users/:id/deactivate', 'POST /api/admin/users/:id/restore', 'POST /api/admin/users/:id/purge', 'POST /api/admin/users/:id/password-reset', 'POST /api/admin/users/:id/mfa-reset', 'POST /api/admin/users/:id/revoke-sessions', 'POST /api/admin/users/invitations', 'POST /api/admin/users/invitations/:id/revoke',
  'POST /api/admin/hiring/hr-access/:userId', 'DELETE /api/admin/hiring/hr-access/:userId', 'DELETE /api/hr/applications/:id',
  'POST /api/admin/widget-sources', 'POST /api/admin/widget-sources/:sourceId/revoke',
  'PUT /api/admin/displays/widget-cohorts/:groupId/widgets',
  'PUT /api/admin/displays/:displayId/zones',
  'PUT /api/admin/displays/:displayId/screen-os/widgets', 'POST /api/admin/displays/:displayId/screen-os/technician', 'POST /api/admin/displays/:displayId/screen-os/technician/code', 'PUT /api/admin/displays/:displayId/screen-os/update-controls',
  'POST /api/admin/displays', 'DELETE /api/admin/displays/:displayId', 'PATCH /api/admin/displays/:displayId/assignment', 'POST /api/admin/displays/:displayId/unpair',
  'POST /api/admin/displays/:displayId/driver-pairing-code', 'POST /api/admin/displays/:displayId/player-release', 'PUT /api/admin/displays/:displayId/sponsor-slot',
  'POST /api/admin/displays/:displayId/commands', 'POST /api/admin/displays/:displayId/commands/:commandId/cancel',
  'POST /api/displays/pairing-code', 'POST /api/displays/:displayId/recovery-code/rotate', 'POST /api/displays/:displayId/recovery-code/revoke',
  'POST /api/admin/v1/brightness', 'POST /api/admin/v1/access', 'POST /api/admin/v1/radius', 'POST /api/admin/v1/location-grants', 'POST /api/admin/network',
  'POST /api/admin/drivers', 'POST /api/admin/drivers/:driverId/identity', 'POST /api/admin/drivers/:driverId/identity/code', 'POST /api/admin/network/vehicle-changes/:id/decision', 'POST /api/admin/drivers/:driverId/restrict', 'POST /api/admin/drivers/:driverId/consent/withdraw', 'POST /api/admin/drivers/:driverId/reactivate', 'POST /api/admin/drivers/:driverId/approval',
  'POST /api/admin/drivers/:driverId/kyc/:documentId/decision', 'POST /api/admin/drivers/:driverId/vehicles/:vehicleId/decision', 'POST /api/admin/drivers/:driverId/beneficiaries/:beneficiaryId/decision', 'POST /api/admin/documents/cleanup',
  'POST /api/admin/partners', 'POST /api/admin/partners/:partnerId/clients', 'POST /api/admin/partners/clients/:clientId/rotate', 'POST /api/admin/partners/clients/:clientId/revoke',
  'POST /api/admin/layout-studio/:layoutId/assign', 'POST /api/admin/layout-studio/:layoutId/publish', 'POST /api/admin/layout-studio/:layoutId/rollback', 'POST /api/admin/layout-studio/:layoutId/archive',
  'POST /api/admin/earnings/:id/:step', 'POST /api/admin/payout-methods/:id/:decision', 'POST /api/admin/payouts/:id/transition',
  'POST /api/admin/deviceos/displays/:displayId/enrollment-code', 'POST /api/admin/deviceos/devices/:managedDeviceId/installer-capability-verification',
  'POST /api/admin/deviceos/devices/:managedDeviceId/revoke', 'POST /api/admin/deviceos/devices/:managedDeviceId/rotate-credential', 'POST /api/admin/deviceos/devices/:managedDeviceId/commands',
  'POST /api/admin/deviceos/applications', 'POST /api/admin/deviceos/applications/:applicationId/allowlist', 'POST /api/admin/deviceos/applications/:applicationId/releases',
  'POST /api/admin/deviceos/releases/:releaseId/approve', 'POST /api/admin/deviceos/deployments', 'POST /api/admin/deviceos/deployments/:campaignId/pause', 'POST /api/admin/deviceos/deployments/:campaignId/resume',
]

test('each privileged write is classified, and the sensitive ones demand a fresh code', { skip: !enabled }, async () => {
  const user = await admin()
  const { accessToken } = await enrol(user.email!)
  await prisma.session.updateMany({ where: { userId: user.id }, data: { mfaVerifiedAt: new Date(Date.now() - 11 * 60_000) } })
  await app.ready()
  const missing: string[] = []
  for (const route of sensitive) {
    const [method, path] = route.split(' ') as ['POST', string]
    assert.ok(app.hasRoute({ method, url: path }), `no such route: ${route}`)
    if (path.startsWith('/api/hr/')) continue // exercised with an HR session above
    const reply = await app.inject({ method, url: path.replace(/:[A-Za-z]+/g, randomUUID()), payload: {}, headers: { authorization: `Bearer ${accessToken}` } })
    if (reply.json().error?.code !== 'MFA_REAUTH_REQUIRED') missing.push(route)
  }
  assert.deepEqual(missing, [])
  for (const route of routine) {
    const [method, path] = route.split(' ') as ['POST', string]
    assert.ok(app.hasRoute({ method, url: path }), `no such route: ${route}`)
  }
  // Routes printed by the server but not classified above.
  const tree = app.printRoutes({ commonPrefix: false })
  const stack: string[] = [], unclassified: string[] = []
  for (const line of tree.split('\n')) {
    const match = line.match(/^([│ ]*)[├└]── (\S*) ?(?:\(([A-Z, ]+)\))?/)
    if (!match) continue
    const depth = match[1]!.length / 4
    stack.length = depth; stack.push(match[2]!)
    const url = stack.join('')
    if (!url.startsWith('/api/admin/')) continue
    for (const method of (match[3] ?? '').split(', ').filter((m) => m && !['GET', 'HEAD', 'OPTIONS'].includes(m)))
      if (![...routine, ...sensitive].includes(`${method} ${url}`)) unclassified.push(`${method} ${url}`)
  }
  assert.deepEqual(unclassified, [])
})
