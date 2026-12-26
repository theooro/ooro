import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_ADMIN_AUTH_INTEGRATION_TESTS === 'true' && /ooro_(test|map)/.test(process.env.DATABASE_URL ?? '')
const LATITUDE = 12.3456789, LONGITUDE = 77.7654321

// Read from source so a new admin read is covered without anyone remembering to list it.
const adminReads = () => [...new Set(readdirSync(new URL('.', import.meta.url))
  .filter(file => file.endsWith('.ts') && !file.endsWith('.test.ts'))
  .flatMap(file => [...readFileSync(new URL(file, import.meta.url), 'utf8').matchAll(/\.get\(\s*'(\/api\/admin\/[^']*)'/g)].map(match => match[1]!)))]

test('no admin read gives Finance or Support a vehicle location', { skip: !enabled }, async (t) => {
  const suffix = randomUUID()
  const userIds: string[] = []
  const tokens = new Map<string, string>()
  for (const role of ['ADMIN', 'FINANCE', 'SUPPORT'] as const) {
    const user = await prisma.user.create({ data: { email: `location-${role}-${suffix}@example.test`, role, accountStatus: 'ACTIVE' } })
    userIds.push(user.id)
    tokens.set(role, (await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken)
  }
  const account = await prisma.user.create({ data: { email: `location-driver-${suffix}@example.test`, role: 'DRIVER' } })
  userIds.push(account.id)
  const driver = await prisma.driver.create({ data: { userId: account.id } })
  const vehicle = await prisma.vehicle.create({ data: { driverId: driver.id, type: 'AUTO', registrationNumber: suffix, manufacturer: 'A', model: 'B' } })
  const at = new Date()
  const screen = await prisma.display.create({ data: { deviceId: `location-${suffix}`, name: 'Synthetic', vehicleId: vehicle.id, lastLatitude: LATITUDE, lastLongitude: LONGITUDE, lastLocationAt: at, lastLocationAccuracy: 5 } })
  await prisma.displayLocationEvent.create({ data: { displayId: screen.id, latitude: LATITUDE, longitude: LONGITUDE, accuracyMeters: 5, occurredAt: at } })
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic location ${suffix}`, status: 'ACTIVE' } })
  await prisma.displayCampaignAssignment.create({ data: { campaignId: campaign.id, displayId: screen.id } })
  const ride = await prisma.ride.create({ data: { driverId: driver.id, displayId: screen.id, provider: 'SYNTHETIC', source: 'MANUAL' } })
  await prisma.rideLocation.create({ data: { rideId: ride.id, latitude: LATITUDE, longitude: LONGITUDE, accuracy: 5, occurredAt: at } })
  const duty = await prisma.dutySession.create({ data: { driverId: driver.id } })
  await prisma.dutyLocationEvent.create({ data: { driverId: driver.id, dutySessionId: duty.id, latitude: LATITUDE, longitude: LONGITUDE, accuracy: 5, occurredAt: at } })
  await prisma.proofOfPlay.create({ data: { proofId: `location-${suffix}`, displayId: screen.id, rideId: ride.id, campaignId: campaign.id, playbackStartedAt: at, expectedDuration: 6, playbackCompleted: true, status: 'VALID', latitude: LATITUDE, longitude: LONGITUDE, locationAccuracy: 5, locationOccurredAt: at } })

  const ids: Record<string, string> = { displayId: screen.id, driverId: driver.id, campaignId: campaign.id, rideId: ride.id, vehicleId: vehicle.id }
  const url = (route: string) => route.replace(/:(\w+)/g, (_, name: string) => ids[name] ?? randomUUID())
  const get = (route: string, role: string) => app.inject({ method: 'GET', url: url(route), headers: { authorization: `Bearer ${tokens.get(role)}` } })
  const leaks = (body: string) => body.includes(String(LATITUDE)) || body.includes(String(LONGITUDE))
  try {
    const routes = adminReads()
    assert.ok(routes.length > 40, `found only ${routes.length} admin reads`)
    // Proves the seeded coordinates really are reachable, so the refusals below mean something.
    assert.ok(leaks((await get('/api/admin/proof-of-play', 'ADMIN')).body), 'an administrator should still see proof locations')
    const leaking: string[] = []
    for (const route of routes) for (const role of ['FINANCE', 'SUPPORT']) {
      const response = await get(route, role)
      if (response.statusCode < 400 && leaks(response.body)) leaking.push(`${role} ${route}`)
    }
    assert.deepEqual(leaking, [])
    t.diagnostic(`${routes.length} admin reads checked for 2 restricted roles`)
  } finally {
    await prisma.proofOfPlay.deleteMany({ where: { displayId: screen.id } })
    await prisma.ride.delete({ where: { id: ride.id } })
    await prisma.dutySession.delete({ where: { id: duty.id } })
    await prisma.campaign.delete({ where: { id: campaign.id } })
    await prisma.display.delete({ where: { id: screen.id } })
    await prisma.vehicle.delete({ where: { id: vehicle.id } })
    await prisma.driver.delete({ where: { id: driver.id } })
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  }
})
