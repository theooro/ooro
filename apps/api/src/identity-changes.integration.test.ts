import assert from 'node:assert/strict'
import test from 'node:test'
import { randomInt, randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'
import { driverEmailOtpHash } from './domain/driver-auth.js'
import { identityCodeHash } from './identity-changes.js'
import { supportedPhone } from './domain/phone-policy.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')
const number = () => `+9197${String(randomInt(10_000_000, 99_999_999))}`
const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

async function driver(data: { phone?: string; phoneVerifiedAt?: Date; email?: string; emailVerifiedAt?: Date }) {
  const user = await prisma.user.create({ data: { ...data, role: 'DRIVER', accountStatus: 'PENDING', driver: { create: {} } }, include: { driver: true } })
  const tokens = await issueTokens(user.id, user.role, user.driver!.id)
  return { user, driverId: user.driver!.id, headers: bearer(tokens.accessToken) }
}
async function admin() {
  const user = await prisma.user.create({ data: { email: `staff-${randomUUID()}@example.test`, role: 'ADMIN', accountStatus: 'ACTIVE' } })
  return { user, headers: bearer((await issueTokens(user.id, user.role, undefined, { mfaVerifiedAt: new Date() })).accessToken) }
}

test('supported countries are configuration, and India is the default', () => {
  assert.equal(supportedPhone('98765 43210'), '+919876543210')
  assert.equal(supportedPhone('+971501234567'), null)
  assert.equal(supportedPhone('+971 50 123 4567', '+91,+971'), '+971501234567')
  assert.equal(supportedPhone('9876543210', '+971'), null)
})

test('an existing driver with an older or foreign number can still sign in', { skip: !enabled }, async () => {
  const foreign = `+1500${randomInt(1_000_000, 9_999_999)}`, local = number().slice(3)
  for (const [stored, typed] of [[foreign, foreign], [`91 ${local.slice(0, 5)} ${local.slice(5)}`, local]]) {
    const existing = await driver({ phone: stored })
    const sent = await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: typed } })
    assert.equal(sent.statusCode, 200, sent.body)
    const verified = await app.inject({ method: 'POST', url: '/api/auth/verify-otp', payload: { phone: typed, code: sent.json().data.devOtp } })
    assert.equal(verified.statusCode, 200, verified.body)
    assert.equal(verified.json().data.user.id, existing.user.id)
  }
})

test('a driver changes a verified number only with codes from the old and the new contact', { skip: !enabled }, async () => {
  const phone = number(), next = number(), email = `keep-${randomUUID()}@example.test`
  const own = await driver({ phone, phoneVerifiedAt: new Date(), email, emailVerifiedAt: new Date() })
  const other = await issueTokens(own.user.id, 'DRIVER', own.driverId)
  const asked = await app.inject({ method: 'POST', url: '/api/driver/identity/change/request', headers: own.headers, payload: { kind: 'phone', value: next } })
  assert.equal(asked.statusCode, 202, asked.body)
  const change = await prisma.identityChange.findFirstOrThrow({ where: { driverId: own.driverId } })
  await prisma.identityChange.update({ where: { id: change.id }, data: { newCodeHash: identityCodeHash(next, '111111'), currentCodeHash: identityCodeHash(change.currentValue, '222222') } })
  const confirm = (newCode: string, currentCode: string) => app.inject({ method: 'POST', url: '/api/driver/identity/change/confirm', headers: own.headers, payload: { kind: 'phone', value: next, newCode, currentCode } })
  // The new number alone is not enough: a borrowed session cannot move the account.
  assert.equal((await confirm('111111', '000001')).statusCode, 401)
  assert.equal((await confirm('111111', '222222')).statusCode, 200)
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: own.user.id } })).phone, next)
  assert.equal((await app.inject({ method: 'GET', url: '/api/drivers/me', headers: own.headers })).statusCode, 200)
  assert.equal((await app.inject({ method: 'GET', url: '/api/drivers/me', headers: bearer(other.accessToken) })).statusCode, 401, 'other sessions end')
  assert.equal(await prisma.auditLog.count({ where: { entityId: own.driverId, action: 'DRIVER_CONTACT_CHANGED' } }), 1)
  assert.equal((await confirm('111111', '222222')).statusCode, 401, 'codes work once')
})

test('a verified e-mail cannot be replaced through the linking endpoint', { skip: !enabled }, async () => {
  const email = `linked-${randomUUID()}@example.test`
  const own = await driver({ email, emailVerifiedAt: new Date() })
  const next = `other-${randomUUID()}@example.test`
  const link = await app.inject({ method: 'POST', url: '/api/driver/auth/email/link/request-otp', headers: own.headers, payload: { email: next } })
  assert.equal(link.statusCode, 409, link.body)
  assert.equal(await prisma.driverEmailOtpChallenge.count({ where: { email: next, codeHash: driverEmailOtpHash(next, '000000') } }), 0)
})

test('staff can move a driver who lost the old contact, with a reason on record', { skip: !enabled }, async () => {
  const own = await driver({ phone: number(), phoneVerifiedAt: new Date() })
  const staff = await admin(), next = number()
  const url = `/api/admin/drivers/${own.driverId}/identity`
  assert.equal((await app.inject({ method: 'POST', url, headers: own.headers, payload: { kind: 'phone', value: next, code: '000000', reason: 'I would like a new one' } })).statusCode, 403)
  assert.equal((await app.inject({ method: 'POST', url: `${url}/code`, headers: staff.headers, payload: { kind: 'phone', value: next } })).statusCode, 202)
  const change = await prisma.identityChange.findFirstOrThrow({ where: { driverId: own.driverId, consumedAt: null } })
  await prisma.identityChange.update({ where: { id: change.id }, data: { newCodeHash: identityCodeHash(next, '333333') } })
  const wrong = await app.inject({ method: 'POST', url, headers: staff.headers, payload: { kind: 'phone', value: next, code: '000001', reason: 'Lost SIM, checked licence in person' } })
  assert.equal(wrong.statusCode, 401, 'staff cannot move an account to a number that did not answer')
  const moved = await app.inject({ method: 'POST', url, headers: staff.headers, payload: { kind: 'phone', value: next, code: '333333', reason: 'Lost SIM, checked licence in person' } })
  assert.equal(moved.statusCode, 200, moved.body)
  assert.equal((await app.inject({ method: 'GET', url: '/api/drivers/me', headers: own.headers })).statusCode, 401)
  const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: own.driverId, action: 'DRIVER_CONTACT_CHANGED_BY_STAFF' } })
  assert.doesNotMatch(JSON.stringify(log), new RegExp(next.slice(3)), 'the audit log holds only a masked number')
})

test('a verified vehicle changes only on staff approval, keeping its history', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const own = await driver({ phone: number(), phoneVerifiedAt: new Date() })
  const vehicle = await prisma.vehicle.create({ data: { driverId: own.driverId, type: 'AUTO', registrationNumber: `KA-${run}`, manufacturer: 'Bajaj', model: 'RE', status: 'VERIFIED' } })
  const earning = await prisma.ride.create({ data: { driverId: own.driverId, vehicleId: vehicle.id, provider: 'TEST', source: 'TEST', state: 'COMPLETED' } })
  const url = `/api/vehicles/${vehicle.id}/change-requests`
  const asked = await app.inject({ method: 'POST', url, headers: own.headers, payload: { registrationNumber: `KA-NEW-${run.toUpperCase()}`, reason: 'Re-registered with the transport office' } })
  assert.equal(asked.statusCode, 201, asked.body)
  assert.equal((await app.inject({ method: 'POST', url, headers: own.headers, payload: { type: 'CAB', reason: 'A second request' } })).statusCode, 409)
  assert.equal((await prisma.vehicle.findUniqueOrThrow({ where: { id: vehicle.id } })).registrationNumber, `KA-${run}`, 'nothing changes before approval')
  const decide = `/api/admin/network/vehicle-changes/${asked.json().data.id}/decision`
  assert.equal((await app.inject({ method: 'POST', url: decide, headers: own.headers, payload: { decision: 'APPROVE', note: 'self approval' } })).statusCode, 403)
  const staff = await admin()
  assert.equal((await app.inject({ method: 'POST', url: decide, headers: staff.headers, payload: { decision: 'APPROVE', note: 'not looked at' } })).statusCode, 422)
  const approved = await app.inject({ method: 'POST', url: decide, headers: staff.headers, payload: { decision: 'APPROVE', note: 'RC checked', rcChecked: true } })
  assert.equal(approved.statusCode, 200, approved.body)
  assert.equal((await prisma.vehicle.findUniqueOrThrow({ where: { id: vehicle.id } })).registrationNumber, `KA-NEW-${run.toUpperCase()}`)
  assert.equal((await prisma.ride.findUniqueOrThrow({ where: { id: earning.id } })).vehicleId, vehicle.id)
  const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: vehicle.id, action: 'VEHICLE_CHANGE_APPROVED' } })
  assert.equal((log.before as { registrationNumber: string }).registrationNumber, `KA-${run}`)
  assert.equal((await app.inject({ method: 'POST', url: decide, headers: staff.headers, payload: { decision: 'REJECT', note: 'too late' } })).statusCode, 409)
})

test('typing someone else\'s contact blocks nothing and opens no other country', { skip: !enabled }, async () => {
  const address = `claim-${randomUUID()}@example.test`
  const claimer = await driver({ email: address, emailVerifiedAt: new Date() })
  await prisma.vehicle.create({ data: { driverId: claimer.driverId, type: 'AUTO', registrationNumber: `KA-C-${randomUUID().slice(0, 8)}`, manufacturer: 'Bajaj', model: 'RE' } })
  const victim = number(), abroad = `+1500${randomInt(1_000_000, 9_999_999)}`
  for (const phone of [victim, abroad]) assert.equal((await app.inject({ method: 'PATCH', url: '/api/drivers/me', headers: claimer.headers, payload: { phone } })).statusCode, 200)
  const stored = await prisma.driver.findUniqueOrThrow({ where: { id: claimer.driverId }, include: { user: true } })
  assert.equal(stored.user.phone, null)
  assert.equal(stored.contactPhone, abroad)
  const sent = await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: victim } })
  const verified = await app.inject({ method: 'POST', url: '/api/auth/verify-otp', payload: { phone: victim, code: sent.json().data.devOtp } })
  assert.equal(verified.statusCode, 200, verified.body)
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: abroad } })).statusCode, 422)
})

test('a signed-in driver cannot add a second sign-in without proving the first', { skip: !enabled }, async () => {
  const own = await driver({ phone: number(), phoneVerifiedAt: new Date() })
  const added = await app.inject({ method: 'POST', url: '/api/driver/auth/email/link/request-otp', headers: own.headers, payload: { email: `extra-${randomUUID()}@example.test` } })
  assert.equal(added.statusCode, 409, added.body)
})
