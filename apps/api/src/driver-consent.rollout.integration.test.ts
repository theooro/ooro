import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'
import { hashSecret } from './http.js'
import { consentEnforced, missingConsents, trackingConsentedSince } from './domain/driver-consent.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

async function driver(run: string) {
  const user = await prisma.user.create({ data: { email: `rollout-${run}@example.test`, role: 'DRIVER', accountStatus: 'ACTIVE', driver: { create: { onboardingStatus: 'APPROVED' } } }, include: { driver: true } })
  const headers = { authorization: `Bearer ${(await issueTokens(user.id, 'DRIVER', user.driver!.id)).accessToken}` }
  return { id: user.driver!.id, post: (url: string, payload: object) => app.inject({ method: 'POST', url, headers, payload }), get: (url: string) => app.inject({ method: 'GET', url, headers }), headers }
}

test('before enforcement the earlier permission rule applies, and a withdrawal still stops duty', { skip: !enabled }, async () => {
  assert.equal(consentEnforced('production'), false)
  assert.equal(consentEnforced('test'), true)
  const person = await driver(randomUUID().slice(0, 8))
  const environment = process.env.NODE_ENV
  const grantPermissions = () => prisma.driverPermissionGrant.createMany({ data: ['LOCATION', 'DATA_PROCESSING'].map(permission => ({ driverId: person.id, permission, granted: true, grantedAt: new Date() })), skipDuplicates: true })
  try {
    process.env.NODE_ENV = 'production'
    // A driver who has never seen the new consent screen is not locked out by it.
    assert.deepEqual(await missingConsents(prisma, person.id), [])
    assert.equal(await trackingConsentedSince(prisma, person.id), null)
    await grantPermissions()
    assert.ok(await trackingConsentedSince(prisma, person.id))
    await prisma.driverConsentEvent.create({ data: { driverId: person.id, purpose: 'LOCATION', version: 1, locale: 'en', contentHash: '0'.repeat(64), action: 'WITHDRAWN', source: 'DRIVER_APP' } })
    assert.deepEqual(await missingConsents(prisma, person.id), ['LOCATION'])
    assert.equal(await trackingConsentedSince(prisma, person.id), null)
  } finally {
    process.env.NODE_ENV = environment
  }
})

test('a driver tracked on the earlier permissions can withdraw', { skip: !enabled }, async () => {
  const person = await driver(randomUUID().slice(0, 8))
  await prisma.driverPermissionGrant.createMany({ data: ['LOCATION', 'DATA_PROCESSING'].map(permission => ({ driverId: person.id, permission, granted: true, grantedAt: new Date() })) })
  const environment = process.env.NODE_ENV
  try {
    process.env.NODE_ENV = 'production'
    assert.ok(await trackingConsentedSince(prisma, person.id))
    const offered = (await person.get('/api/driver/consent?locale=en')).json().data
    assert.ok(offered.items.every((item: { canWithdraw: boolean }) => item.canWithdraw), 'a legacy-permission driver is offered the withdrawal')
    assert.match(offered.labels.withdrawEffect, /cannot start duty/)
    assert.equal((await person.post('/api/driver/consent/withdraw', { purpose: 'LOCATION' })).statusCode, 200)
    assert.equal(await trackingConsentedSince(prisma, person.id), null)
    assert.deepEqual(await missingConsents(prisma, person.id), ['LOCATION'])
    // Reporting the Android permission again does not undo the withdrawal.
    await app.inject({ method: 'PATCH', url: '/api/driver/permissions', headers: person.headers, payload: { permission: 'LOCATION', granted: true } })
    assert.equal(await trackingConsentedSince(prisma, person.id), null)
  } finally {
    process.env.NODE_ENV = environment
  }
})

test('screen shifts need consent, and withdrawal ends an open one', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const person = await driver(run)
  const organization = await prisma.organization.create({ data: { name: `Rollout fleet ${run}`, type: 'FLEET', verificationStatus: 'VERIFIED' } })
  const vehicle = await prisma.vehicle.create({ data: { driverId: person.id, type: 'AUTO', registrationNumber: `KA-R-${run}`, manufacturer: 'Bajaj', model: 'RE', status: 'VERIFIED', fleetOrganizationId: organization.id } })
  const screen = await prisma.display.create({ data: { deviceId: `rollout-${run}`, name: `Rollout ${run}`, vehicleId: vehicle.id, state: 'READY', deviceTokenHash: `rollout-token-${run}` } })
  const access = await prisma.driverAccess.create({ data: { driverId: person.id, vehicleId: vehicle.id, displayId: screen.id } })
  const start = (expectedShiftId: string | null) => person.post('/api/v1/driver/switch', { accessId: access.id, expectedShiftId })

  assert.equal((await start(null)).statusCode, 403)
  const offered = (await person.get('/api/driver/consent?locale=en')).json().data.items
  for (const item of offered) assert.equal((await person.post('/api/driver/consent', { purpose: item.purpose, version: item.version, locale: 'en', contentHash: item.contentHash })).statusCode, 200)
  const started = await start(null)
  assert.equal(started.statusCode, 200, started.body)
  const shiftId = started.json().data.id
  const ride = () => person.post('/api/v1/driver/rides', { shiftId, requestId: randomUUID(), provider: 'MANUAL', startedAt: new Date().toISOString() })
  assert.equal((await ride()).statusCode, 200)

  // A partner sees the vehicle only while the driver's consent stands, not merely while the shift is open.
  const token = randomBytes(32).toString('hex')
  await prisma.partnerLocationGrant.create({ data: { partner: `Partner ${run}`, shiftId, tokenHash: hashSecret(token), fields: ['latitude'], expiresAt: new Date(Date.now() + 600_000) } })
  const partner = () => app.inject({ method: 'GET', url: '/api/v1/partner/location', headers: { authorization: `Bearer ${token}` } })
  assert.equal((await partner()).statusCode, 200)
  const events = await prisma.driverConsentEvent.findMany({ where: { driverId: person.id } })
  await prisma.driverConsentEvent.updateMany({ where: { driverId: person.id }, data: { contentHash: '0'.repeat(64) } })
  await prisma.partnerLocationGrant.updateMany({ where: { shiftId }, data: { lastReadAt: null } })
  assert.equal((await partner()).statusCode, 403, 'consent to the current wording is missing')
  for (const event of events) await prisma.driverConsentEvent.update({ where: { id: event.id }, data: { contentHash: event.contentHash } })

  assert.equal((await person.post('/api/driver/consent/withdraw', { purpose: 'DATA_PROCESSING' })).statusCode, 200)
  assert.ok((await prisma.driverShift.findUniqueOrThrow({ where: { id: shiftId } })).endedAt)
  assert.equal(await prisma.ride.count({ where: { shiftId, completedAt: null } }), 0)
  assert.equal((await ride()).statusCode, 403)
  assert.equal((await start(null)).statusCode, 403)
})

test('operations can record a withdrawal a driver asks for, and cannot give consent', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const person = await driver(run)
  await prisma.driverPermissionGrant.createMany({ data: ['LOCATION', 'DATA_PROCESSING'].map(permission => ({ driverId: person.id, permission, granted: true, grantedAt: new Date() })) })
  const staff = async (role: string) => (await issueTokens((await prisma.user.create({ data: { email: `assist-${role}-${run}@example.test`, role, accountStatus: 'ACTIVE' } })).id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const call = async (token: string, payload: object) => app.inject({ method: 'POST', url: `/api/admin/drivers/${person.id}/consent/withdraw`, headers: { authorization: `Bearer ${token}` }, payload })
  const request = { purpose: 'LOCATION', reason: 'Driver asked by phone, ticket 42' }
  assert.equal((await call(await staff('FINANCE'), request)).statusCode, 403)
  assert.equal((await call(person.headers.authorization.slice(7), request)).statusCode, 403)
  const operations = await staff('OPERATIONS')
  assert.equal((await call(operations, { purpose: 'LOCATION', reason: 'no' })).statusCode, 422)
  assert.deepEqual((await call(operations, request)).json().data, { withdrawn: true })
  assert.deepEqual((await call(operations, request)).json().data, { withdrawn: false })
  const event = await prisma.driverConsentEvent.findFirstOrThrow({ where: { driverId: person.id }, orderBy: { sequence: 'desc' } })
  assert.deepEqual([event.action, event.source], ['WITHDRAWN', 'STAFF_ASSISTED'])
  assert.equal(await prisma.auditLog.count({ where: { entityId: event.id, actorRole: 'OPERATIONS' } }), 1)
})
