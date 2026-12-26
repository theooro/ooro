import assert from 'node:assert/strict'
import test from 'node:test'
import { randomInt, randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'
import { createPasswordToken, hashPassword, passwordTokenHash, verifyPassword } from './domain/admin-password-auth.js'
import { emailProvider } from './domain/transactional-email.js'

const enabled = process.env.OORO_ADMIN_AUTH_INTEGRATION_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')
const password = 'correct horse battery staple'
const reason = 'Owner integration test'
const mobile = () => `+9198${String(randomInt(0, 100_000_000)).padStart(8, '0')}`

async function account(role: string, data: Record<string, unknown> = {}) {
  const id = randomUUID()
  return prisma.user.create({ data: { phone: mobile(), email: `owner-test-${id}@example.test`, name: role, role, accountStatus: 'ACTIVE', passwordHash: await hashPassword(password), ...data } })
}
const session = async (user: { id: string; role: string }) => (await issueTokens(user.id, user.role, undefined, { mfaVerifiedAt: new Date() }))
const call = async (method: 'GET' | 'HEAD' | 'PATCH' | 'PUT' | 'POST' | 'DELETE' | 'OPTIONS', url: string, token?: string, payload?: object, headers: Record<string, string> = {}) =>
  app.inject({ method, url, payload, headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) } })

async function setup() {
  const owner = await account('SUPER_ADMIN')
  process.env.OORO_PRIMARY_OWNER_USER_ID = owner.id
  const other = await account('SUPER_ADMIN')
  return { owner, other, ownerToken: (await session(owner)).accessToken, otherToken: (await session(other)).accessToken }
}
async function invite(createdById: string, email: string, extra: Record<string, unknown> = {}) {
  const token = createPasswordToken()
  const row = await prisma.adminInvitation.create({ data: { email, name: 'Invitee', role: 'SUPPORT', tokenHash: passwordTokenHash(token), expiresAt: new Date(Date.now() + 3600000), createdById, ...extra } })
  return { token, row }
}
const accept = (token: string, phone: string, secret = password) => call('POST', '/api/auth/admin/accept-invitation', undefined, { token, phone, password: secret })

test.after(async () => { delete process.env.OORO_PRIMARY_OWNER_USER_ID; await app.close(); await prisma.$disconnect() })

test('only the configured owner can read or change accounts, whatever the method', { skip: !enabled }, async () => {
  const { owner, other, ownerToken, otherToken } = await setup()
  const target = await account('OPERATIONS')
  const base = `/api/admin/users/${target.id}`
  const attempts = [
    ['GET', base], ['HEAD', base], ['PATCH', base, { role: 'SUPER_ADMIN', reason }], ['DELETE', base, { reason }],
    ...['deactivate', 'restore', 'password-reset', 'revoke-sessions', 'mfa-reset'].map((name) => ['POST', `${base}/${name}`, { reason }]),
    ['POST', `${base}/purge`, { reason, confirm: target.email }],
    ['PATCH', `/api/admin/users/${owner.id}`, { email: 'taken-over@example.test', reason }],
    ['DELETE', `/api/admin/users/${owner.id}`, { reason }],
    ['POST', `/api/admin/users/${owner.id}/mfa-reset`, { reason }],
    ['POST', '/api/admin/users/invitations', { name: 'Grab', email: target.email, role: 'SUPER_ADMIN', existingUserId: target.id }],
    ['POST', `/api/admin/hiring/hr-access/${target.id}`, {}],
  ]
  for (const [method, url, body] of attempts as ['GET', string, object?][]) {
    const reply = await call(method, url, otherToken, body)
    assert.equal(reply.statusCode, 403, `${method} ${url}: ${reply.body}`)
    assert.equal((await call(method, url, undefined, body)).statusCode, 401, `anonymous ${method} ${url}`)
  }
  // Methods that are not routed, or are claimed by a header, reach nothing.
  assert.equal((await call('PUT', base, otherToken, { reason })).statusCode, 404)
  assert.equal((await call('PUT', base, ownerToken, { reason })).statusCode, 404)
  assert.equal((await call('POST', base, otherToken, { reason }, { 'x-http-method-override': 'DELETE' })).statusCode, 404)
  assert.equal((await call('GET', `/api/admin/users/%${target.id.charCodeAt(0).toString(16)}${target.id.slice(1)}`, otherToken)).statusCode, 403)
  const untouched = await prisma.user.findUniqueOrThrow({ where: { id: target.id } })
  assert.deepEqual([untouched.role, untouched.accountStatus, untouched.deletedAt], ['OPERATIONS', 'ACTIVE', null])
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).email, owner.email)

  const listing = (await call('GET', '/api/admin/users?take=100', otherToken)).json().data
  assert.equal(listing.viewer.isOwner, false)
  assert.ok(listing.users.every((user: { role: string }) => user.role !== 'DRIVER'))
  assert.equal((await call('GET', '/api/auth/session', otherToken)).json().data.isOwner, false)
  assert.equal((await call('GET', '/api/auth/session', ownerToken)).json().data.isOwner, true)
  assert.equal((await call('GET', base, ownerToken)).statusCode, 200)

  // Without configuration nobody is the owner; holding SUPER_ADMIN is not enough.
  delete process.env.OORO_PRIMARY_OWNER_USER_ID
  assert.equal((await call('GET', base, ownerToken)).statusCode, 403)
  process.env.OORO_PRIMARY_OWNER_USER_ID = other.email!
  assert.equal((await call('GET', base, otherToken)).statusCode, 403)
})

test('the owner edits details with normalised duplicate checks and a full audit trail', { skip: !enabled }, async () => {
  const { owner, ownerToken } = await setup()
  const holder = await account('SUPPORT')
  const legacy = mobile()
  const oldStyle = await account('DRIVER', { phone: `0${legacy.slice(3)}`, passwordHash: null })
  const target = await account('OPERATIONS')
  const targetSession = await session(target)
  const patch = (body: object, id = target.id) => call('PATCH', `/api/admin/users/${id}`, ownerToken, body)

  const byEmail = await patch({ email: ` ${holder.email!.toUpperCase()} `.trim(), reason })
  assert.equal(byEmail.statusCode, 409, byEmail.body)
  assert.equal(byEmail.json().error.conflicts[0].id, holder.id)
  const byPhone = await patch({ phone: `${legacy.slice(3, 8)} ${legacy.slice(8)}`, reason })
  assert.equal(byPhone.statusCode, 409, byPhone.body)
  assert.equal(byPhone.json().error.conflicts[0].id, oldStyle.id)
  assert.equal((await patch({ name: 'No reason' })).statusCode, 422)
  assert.equal((await patch({ role: 'SUPPORT', reason }, owner.id)).statusCode, 403)
  assert.equal((await patch({ role: 'ADMIN', reason }, oldStyle.id)).statusCode, 409)

  const email = `renamed-${randomUUID()}@example.test`
  const phone = mobile()
  const changed = await patch({ name: 'Renamed', email, phone: phone.slice(3), role: 'FINANCE', reason })
  assert.equal(changed.statusCode, 200, changed.body)
  assert.deepEqual([changed.json().data.user.phone, changed.json().data.user.email, changed.json().data.user.role], [phone, email, 'FINANCE'])
  assert.equal((await call('GET', '/api/auth/session', targetSession.accessToken)).statusCode, 401)
  const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: target.id, action: 'ACCOUNT_UPDATED' } })
  assert.equal(log.actorId, owner.id)
  assert.equal((log.before as { email: string }).email, target.email)
  assert.equal((log.after as { email: string }).email, email)
  assert.equal((log.after as { reason: string }).reason, reason)
})

test('deactivate, delete and restore close access without losing records', { skip: !enabled }, async () => {
  const { owner, ownerToken } = await setup()
  const driverUser = await account('DRIVER', { accountStatus: 'PENDING', passwordHash: null })
  const driver = await prisma.driver.create({ data: { userId: driverUser.id } })
  const tokens = await issueTokens(driverUser.id, 'DRIVER', driver.id)
  const act = (name: string, id = driverUser.id) => call('POST', `/api/admin/users/${id}/${name}`, ownerToken, { reason })

  assert.equal((await act('deactivate', owner.id)).statusCode, 409)
  assert.equal((await call('DELETE', `/api/admin/users/${owner.id}`, ownerToken, { reason })).statusCode, 409)
  assert.equal((await act('deactivate')).statusCode, 200)
  assert.equal((await call('GET', '/api/drivers/me', tokens.accessToken)).statusCode, 401)
  assert.equal((await call('POST', '/api/auth/refresh', undefined, { refreshToken: tokens.refreshToken })).statusCode, 401)
  await assert.rejects(issueTokens(driverUser.id, 'DRIVER', driver.id), /deactivated/)

  assert.equal((await call('DELETE', `/api/admin/users/${driverUser.id}`, ownerToken, { reason })).statusCode, 200)
  const purge = (confirm: string) => call('POST', `/api/admin/users/${driverUser.id}/purge`, ownerToken, { reason, confirm })
  assert.equal((await purge('wrong@example.test')).statusCode, 422)
  const blocked = await purge(driverUser.email!)
  assert.equal(blocked.statusCode, 409, blocked.body)
  assert.match(blocked.json().error.message, /driverProfile/)

  assert.equal((await act('restore')).statusCode, 200)
  const restored = await prisma.user.findUniqueOrThrow({ where: { id: driverUser.id }, include: { driver: true } })
  assert.deepEqual([restored.accountStatus, restored.deletedAt, restored.deactivatedAt, restored.driver?.id], ['PENDING', null, null, driver.id])

  const unused = await account('SUPPORT')
  assert.equal((await call('POST', `/api/admin/users/${unused.id}/purge`, ownerToken, { reason, confirm: unused.email })).statusCode, 409)
  assert.equal((await call('DELETE', `/api/admin/users/${unused.id}`, ownerToken, { reason })).statusCode, 200)
  const purged = await call('POST', `/api/admin/users/${unused.id}/purge`, ownerToken, { reason, confirm: unused.email })
  assert.equal(purged.statusCode, 200, purged.body)
  assert.equal(await prisma.user.count({ where: { id: unused.id } }), 0)
  assert.equal(await prisma.auditLog.count({ where: { entityId: unused.id, action: 'ACCOUNT_PURGED' } }), 1)
})

test('a password reset link goes to the account inbox and is never returned', { skip: !enabled }, async () => {
  const { ownerToken } = await setup()
  const target = await account('ADMIN')
  const original = emailProvider.send
  let sent = 0
  emailProvider.send = async () => { sent++; return 'SIMULATED' }
  try {
    const reply = await call('POST', `/api/admin/users/${target.id}/password-reset`, ownerToken, { reason })
    assert.equal(reply.statusCode, 200, reply.body)
    assert.deepEqual(reply.json().data, { sent: true })
    assert.equal(sent, 1)
    assert.ok((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).passwordResetTokenHash)
  } finally { emailProvider.send = original }
})

test('invitation conflicts are shown to the owner only and resolved without merging', { skip: !enabled }, async () => {
  const { owner, ownerToken, otherToken } = await setup()
  const phone = mobile()
  const holder = await account('DRIVER', { phone: phone.slice(3), passwordHash: null })
  const email = `invitee-${randomUUID()}@example.test`
  const { token, row } = await invite(owner.id, email)

  const refused = await accept(token, phone)
  assert.equal(refused.statusCode, 409, refused.body)
  assert.equal(refused.body.includes(holder.email!), false)
  assert.equal(await prisma.user.count({ where: { email } }), 0)
  const listed = async (bearer: string) => (await call('GET', '/api/admin/users/invitations?take=100', bearer)).json().data.items.find((item: { id: string }) => item.id === row.id)
  assert.equal((await listed(ownerToken)).conflicts[0].id, holder.id)
  assert.equal('conflicts' in (await listed(otherToken)), false)
  assert.equal('conflictUserId' in (await listed(otherToken)), false)

  // The owner corrects the other account, then the same link works.
  assert.equal((await call('PATCH', `/api/admin/users/${holder.id}`, ownerToken, { phone: mobile(), reason })).statusCode, 200)
  const accepted = await accept(token, phone)
  assert.equal(accepted.statusCode, 200, accepted.body)
  assert.notEqual(accepted.json().data.user.id, holder.id)
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: holder.id } })).role, 'DRIVER')
})

test('an existing account takes a role only by owner invitation and its own password', { skip: !enabled }, async () => {
  const { owner, ownerToken, otherToken } = await setup()
  const existing = await account('SUPPORT')
  const body = { name: 'Existing', email: existing.email!.toUpperCase(), role: 'OPERATIONS' }
  const shown = await call('POST', '/api/admin/users/invitations', ownerToken, body)
  assert.equal(shown.statusCode, 409)
  assert.equal(shown.json().error.conflicts[0].id, existing.id)
  const hidden = await call('POST', '/api/admin/users/invitations', otherToken, body)
  assert.equal(hidden.statusCode, 409)
  assert.equal(hidden.json().error.conflicts, undefined)

  const original = emailProvider.send
  emailProvider.send = async () => 'SIMULATED'
  try {
    assert.equal((await call('POST', '/api/admin/users/invitations', ownerToken, { ...body, existingUserId: existing.id })).statusCode, 201)
  } finally { emailProvider.send = original }

  const { token } = await invite(owner.id, existing.email!, { role: 'OPERATIONS', targetUserId: existing.id })
  assert.equal((await accept(token, existing.phone!, 'not the current password')).statusCode, 401)
  assert.equal((await accept(token, mobile())).statusCode, 409)
  const linked = await accept(token, existing.phone!)
  assert.equal(linked.statusCode, 200, linked.body)
  assert.equal(linked.json().data.user.id, existing.id)
  const after = await prisma.user.findUniqueOrThrow({ where: { id: existing.id } })
  assert.equal(after.role, 'OPERATIONS')
  assert.equal(await verifyPassword(after.passwordHash, password), true)
})

test('an upper-cased ID cannot get round the owner protections', { skip: !enabled }, async () => {
  const { owner, ownerToken } = await setup()
  const base = `/api/admin/users/${owner.id.toUpperCase()}`
  assert.equal((await call('DELETE', base, ownerToken, { reason })).statusCode, 409)
  assert.equal((await call('POST', `${base}/deactivate`, ownerToken, { reason })).statusCode, 409)
  assert.equal((await call('PATCH', base, ownerToken, { role: 'SUPPORT', reason })).statusCode, 403)
  assert.equal((await call('PATCH', base, ownerToken, { accountStatus: 'SUSPENDED', reason })).statusCode, 403)
  assert.equal((await call('POST', `${base}/mfa-reset`, ownerToken, { reason })).statusCode, 409)
  const after = await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })
  assert.deepEqual([after.role, after.accountStatus, after.deletedAt], ['SUPER_ADMIN', 'ACTIVE', null])
})

test('an earlier invitation cannot undo a suspension or HR access', { skip: !enabled }, async () => {
  const { owner, ownerToken } = await setup()
  const link = (target: { id: string; email: string | null }) => invite(owner.id, target.email!, { role: 'OPERATIONS', targetUserId: target.id })

  const suspended = await account('SUPPORT')
  const first = await link(suspended)
  assert.equal((await call('PATCH', `/api/admin/users/${suspended.id}`, ownerToken, { accountStatus: 'SUSPENDED', reason })).statusCode, 200)
  assert.equal((await accept(first.token, suspended.phone!)).statusCode, 400)
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: suspended.id } })).accountStatus, 'SUSPENDED')

  const hr = await account('SUPPORT')
  const second = await link(hr)
  assert.equal((await call('POST', `/api/admin/hiring/hr-access/${hr.id}`, ownerToken, {})).statusCode, 201)
  assert.equal((await accept(second.token, hr.phone!)).statusCode, 400)
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: hr.id } })).role, 'HR')

  // Suspended some other way, with the invitation still open: acceptance refuses.
  const stale = await account('SUPPORT')
  const third = await link(stale)
  await prisma.user.update({ where: { id: stale.id }, data: { accountStatus: 'SUSPENDED' } })
  assert.equal((await accept(third.token, stale.phone!)).statusCode, 400)
})

test('a reset that cannot be delivered is still on the audit record', { skip: !enabled }, async () => {
  const { owner, ownerToken } = await setup()
  const target = await account('ADMIN')
  const original = emailProvider.send
  emailProvider.send = async () => { throw new Error('mail is down') }
  try {
    const reply = await call('POST', `/api/admin/users/${target.id}/password-reset`, ownerToken, { reason })
    assert.equal(reply.statusCode, 502, reply.body)
    const log = await prisma.auditLog.findFirst({ where: { entityId: target.id, action: 'ACCOUNT_PASSWORD_RESET_REQUESTED' } })
    assert.equal(log?.actorId, owner.id)
    assert.equal(await prisma.auditLog.count({ where: { entityId: target.id, action: 'ACCOUNT_PASSWORD_RESET_SENT' } }), 0)
  } finally { emailProvider.send = original }
})

test('a sign-in that overlaps deactivation gets no session', { skip: !enabled }, async () => {
  const user = await account('DRIVER')
  let pending: Promise<string> | undefined
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { deactivatedAt: new Date() } })
    pending = issueTokens(user.id, 'DRIVER').then(() => 'issued', () => 'refused')
    await new Promise((resolve) => setTimeout(resolve, 500))
  })
  assert.equal(await pending, 'refused')
  assert.equal(await prisma.session.count({ where: { userId: user.id, revokedAt: null } }), 0)
})

test('driver actions cannot suspend or reactivate an administrator', { skip: !enabled }, async () => {
  const { other, otherToken } = await setup()
  const target = await account('ADMIN')
  const driver = await prisma.driver.create({ data: { userId: target.id, onboardingStatus: 'SUSPENDED' } })
  for (const name of ['restrict', 'reactivate']) {
    const reply = await call('POST', `/api/admin/drivers/${driver.id}/${name}`, otherToken)
    assert.equal(reply.statusCode, 403, `${name}: ${reply.body}`)
  }
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).accountStatus, 'ACTIVE')
  assert.ok(other.id)
})
