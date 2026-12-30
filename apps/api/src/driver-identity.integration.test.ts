import assert from 'node:assert/strict'
import test from 'node:test'
import { randomInt, randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')
const number = () => `+9198${String(randomInt(10_000_000, 99_999_999))}`

async function driver(data: { phone?: string; phoneVerifiedAt?: Date; email?: string; emailVerifiedAt?: Date }, identity?: string) {
  const user = await prisma.user.create({ data: { ...data, role: 'DRIVER', accountStatus: 'PENDING', driver: { create: {} } }, include: { driver: true } })
  if (identity) await prisma.driverAuthIdentity.create({ data: { driverId: user.driver!.id, userId: user.id, provider: 'email', subject: identity, email: identity, verifiedAt: new Date() } })
  const tokens = await issueTokens(user.id, user.role, user.driver!.id)
  return { user, headers: { authorization: `Bearer ${tokens.accessToken}` } }
}
const signInByPhone = async (phone: string) => {
  const sent = await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone } })
  assert.equal(sent.statusCode, 200, sent.body)
  const verified = await app.inject({ method: 'POST', url: '/api/auth/verify-otp', payload: { phone, code: sent.json().data.devOtp } })
  assert.equal(verified.statusCode, 200, verified.body)
  return verified.json().data.user.id as string
}

test('typing someone else\'s number into a profile does not capture their account', { skip: !enabled }, async () => {
  const address = `attacker-${randomUUID()}@example.test`
  const attacker = await driver({ email: address, emailVerifiedAt: new Date() }, address)
  const victimPhone = number()
  const claimed = await app.inject({ method: 'PATCH', url: '/api/drivers/me', headers: attacker.headers, payload: { phone: victimPhone } })
  assert.equal(claimed.statusCode, 200, claimed.body)
  assert.notEqual(await signInByPhone(victimPhone), attacker.user.id)
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: attacker.user.id } })).phone, null)
})

test('a verified login number or e-mail cannot be changed or cleared from the profile', { skip: !enabled }, async () => {
  const phone = number(), email = `own-${randomUUID()}@example.test`
  const own = await driver({ phone, phoneVerifiedAt: new Date(), email, emailVerifiedAt: new Date() }, email)
  for (const payload of [{ phone: number() }, { email: `victim-${randomUUID()}@example.test` }]) {
    const changed = await app.inject({ method: 'PATCH', url: '/api/drivers/me', headers: own.headers, payload })
    assert.equal(changed.statusCode, 409, changed.body)
  }
  // The app resends what it holds, and sends null for a blank field.
  const resent = await app.inject({ method: 'PATCH', url: '/api/drivers/me', headers: own.headers, payload: { name: 'Same', phone, email: null } })
  assert.equal(resent.statusCode, 200, resent.body)
  const after = await prisma.user.findUniqueOrThrow({ where: { id: own.user.id } })
  assert.deepEqual([after.phone, after.email, Boolean(after.emailVerifiedAt)], [phone, email, true])
})

test('a driver account staff created is still found by its number, however it is typed', { skip: !enabled }, async () => {
  const phone = number()
  const created = await driver({ phone })
  assert.equal(await signInByPhone(phone.slice(3)), created.user.id)
  assert.equal((await app.inject({ method: 'GET', url: '/api/drivers/me', headers: created.headers })).statusCode, 401, 'earlier sessions end')
})

test('one number cannot be used to send codes without end', { skip: !enabled }, async () => {
  const phone = number()
  const first = await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone } })
  assert.equal(first.statusCode, 200, first.body)
  // Different spellings of the number share its cooldown.
  for (const again of [phone, phone.slice(3), `0${phone.slice(3)}`]) assert.equal((await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: again } })).statusCode, 429, again)
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: '+15005550006' } })).statusCode, 422)
})

test('a verified vehicle keeps its identity until staff verify a change', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const own = await driver({ phone: number(), phoneVerifiedAt: new Date() })
  const vehicle = await prisma.vehicle.create({ data: { driverId: own.user.driver!.id, type: 'AUTO', registrationNumber: `KA-${run}`, manufacturer: 'Bajaj', model: 'RE', status: 'VERIFIED' } })
  const rewrite = await app.inject({ method: 'PATCH', url: `/api/vehicles/${vehicle.id}`, headers: own.headers, payload: { registrationNumber: `KA-other-${run}` } })
  assert.equal(rewrite.statusCode, 409, rewrite.body)
  const harmless = await app.inject({ method: 'PATCH', url: `/api/vehicles/${vehicle.id}`, headers: own.headers, payload: { registrationNumber: `KA-${run}`, model: 'RE Compact' } })
  assert.equal(harmless.statusCode, 200, harmless.body)
  assert.equal((await prisma.vehicle.findUniqueOrThrow({ where: { id: vehicle.id } })).registrationNumber, `KA-${run}`)
})

test('an address typed into a profile does not stop its owner getting a code', { skip: !enabled }, async () => {
  const squatter = await driver({ phone: number(), phoneVerifiedAt: new Date() })
  const email = `owner-${randomUUID()}@example.test`
  assert.equal((await app.inject({ method: 'PATCH', url: '/api/drivers/me', headers: squatter.headers, payload: { email } })).statusCode, 200)
  assert.equal((await app.inject({ method: 'POST', url: '/api/driver/auth/email/request-otp', payload: { email } })).statusCode, 202)
  assert.equal(await prisma.driverEmailOtpChallenge.count({ where: { email } }), 1)
})

test('a driver with real records is never split into a new account', { skip: !enabled }, async () => {
  const address = `records-${randomUUID()}@example.test`, phone = number()
  const own = await driver({ email: address, emailVerifiedAt: new Date(), phone }, address)
  await prisma.vehicle.create({ data: { driverId: own.user.driver!.id, type: 'AUTO', registrationNumber: `KA-R-${randomUUID().slice(0, 8)}`, manufacturer: 'Bajaj', model: 'RE' } })
  const sent = await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone } })
  const verified = await app.inject({ method: 'POST', url: '/api/auth/verify-otp', payload: { phone, code: sent.json().data.devOtp } })
  assert.equal(verified.statusCode, 409, verified.body)
  assert.equal(verified.json().error.code, 'SIGN_IN_ANOTHER_WAY')
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: own.user.id } })).phone, phone)
  assert.equal(await prisma.user.count({ where: { phone } }), 1)
})

test('an approved driver cannot rewrite a vehicle even before it is marked verified', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const own = await driver({ phone: number(), phoneVerifiedAt: new Date() })
  await prisma.user.update({ where: { id: own.user.id }, data: { accountStatus: 'ACTIVE' } })
  const vehicle = await prisma.vehicle.create({ data: { driverId: own.user.driver!.id, type: 'AUTO', registrationNumber: `KA-A-${run}`, manufacturer: 'Bajaj', model: 'RE' } })
  assert.equal((await app.inject({ method: 'PATCH', url: `/api/vehicles/${vehicle.id}`, headers: own.headers, payload: { registrationNumber: `KA-B-${run}` } })).statusCode, 409)
})
