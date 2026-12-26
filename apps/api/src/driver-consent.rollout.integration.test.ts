import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'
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

  assert.equal((await person.post('/api/driver/consent/withdraw', { purpose: 'DATA_PROCESSING' })).statusCode, 200)
  assert.ok((await prisma.driverShift.findUniqueOrThrow({ where: { id: shiftId } })).endedAt)
  assert.equal(await prisma.ride.count({ where: { shiftId, completedAt: null } }), 0)
  assert.equal((await ride()).statusCode, 403)
  assert.equal((await start(null)).statusCode, 403)
})
