import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { app } from './server.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('the driver dashboard totals every earning, not only the newest ones it lists', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const user = await prisma.user.create({ data: { phone: `money-${run}`, role: 'DRIVER', accountStatus: 'ACTIVE' } })
  const driver = await prisma.driver.create({ data: { userId: user.id } })
  await prisma.earningEntry.createMany({ data: Array.from({ length: 150 }, (_, index) => ({ driverId: driver.id, type: 'RIDE', amountMinor: 100n, status: index < 120 ? 'AVAILABLE' as const : 'PENDING' as const })) })
  try {
    const { accessToken } = await issueTokens(user.id, 'DRIVER', driver.id)
    const response = await app.inject({ method: 'GET', url: '/api/driver/dashboard', headers: { authorization: `Bearer ${accessToken}` } })
    assert.equal(response.statusCode, 200, response.body)
    const { earnings } = response.json().data
    assert.deepEqual([Number(earnings.availableMinor), Number(earnings.pendingMinor), Number(earnings.lifetimeMinor)], [12000, 3000, 15000])
    assert.equal(earnings.entries.length, 100)
  } finally {
    await prisma.earningEntry.deleteMany({ where: { driverId: driver.id } })
    await prisma.driver.delete({ where: { id: driver.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await app.close()
  }
})
