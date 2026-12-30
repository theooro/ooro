import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_ADMIN_AUTH_INTEGRATION_TESTS === 'true' && /ooro_(test|map)/.test(process.env.DATABASE_URL ?? '')

test('driver data needs driver access and never carries credential hashes', { skip: !enabled }, async () => {
  const suffix = randomUUID()
  const userIds: string[] = []
  const tokens = new Map<string, string>()
  for (const role of ['ADMIN', 'FINANCE', 'SUPPORT'] as const) {
    const user = await prisma.user.create({ data: { email: `privacy-${role}-${suffix}@example.test`, role, accountStatus: 'ACTIVE' } })
    userIds.push(user.id)
    tokens.set(role, (await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken)
  }
  const account = await prisma.user.create({ data: { name: 'Synthetic driver', email: `privacy-driver-${suffix}@example.test`, role: 'DRIVER', passwordHash: 'synthetic-hash', passwordResetTokenHash: `reset-${suffix}` } })
  userIds.push(account.id)
  const driver = await prisma.driver.create({ data: { userId: account.id } })
  const vehicle = await prisma.vehicle.create({ data: { driverId: driver.id, type: 'AUTO', registrationNumber: suffix, manufacturer: 'A', model: 'B' } })
  const screen = await prisma.display.create({ data: { deviceId: `privacy-${suffix}`, name: 'Synthetic', vehicleId: vehicle.id, deviceTokenHash: `device-${suffix}` } })
  const ride = await prisma.ride.create({ data: { driverId: driver.id, provider: 'SYNTHETIC', source: 'MANUAL' } })
  const get = (url: string, role: string) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${tokens.get(role)}` } })
  try {
    for (const path of ['review', 'duty-sessions', 'activation-history']) {
      for (const role of ['FINANCE', 'SUPPORT']) assert.equal((await get(`/api/admin/drivers/${driver.id}/${path}`, role)).statusCode, 403, `${role} ${path}`)
    }
    for (const url of ['/api/admin/drivers', '/api/admin/vehicles', `/api/admin/drivers/${driver.id}/review`, '/api/admin/displays', '/api/admin/rides']) {
      const response = await get(url, 'ADMIN')
      assert.equal(response.statusCode, 200, url)
      assert.doesNotMatch(response.body, /passwordHash|TokenHash|synthetic-hash/i, url)
    }
    assert.match((await get(`/api/admin/drivers/${driver.id}/review`, 'ADMIN')).body, /Synthetic driver/)
  } finally {
    await prisma.ride.delete({ where: { id: ride.id } })
    await prisma.display.delete({ where: { id: screen.id } })
    await prisma.vehicle.delete({ where: { id: vehicle.id } })
    await prisma.driver.delete({ where: { id: driver.id } })
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  }
})
