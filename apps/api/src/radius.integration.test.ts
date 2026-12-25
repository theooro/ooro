import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma as db } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true'

test('admin radius overview reports complete totals from real records', { skip: !enabled }, async () => {
  delete process.env.OORO_RADIUS_POLICY
  async function token(role: 'ADMIN' | 'FINANCE') {
    const user = await db.user.create({ data: { role, accountStatus: 'ACTIVE' } })
    return (await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  }
  const admin = await token('ADMIN')
  const get = async (bearer: string) =>
    app.inject({ url: '/api/admin/v1/radius', headers: { authorization: 'Bearer ' + bearer } })
  assert.equal((await get(await token('FINANCE'))).statusCode, 403)

  const before = (await get(admin)).json().data
  assert.equal(before.policy, null)

  const org = await db.organization.create({ data: { name: 'Overview Brand', type: 'BRAND', verificationStatus: 'VERIFIED' } })
  const accountId = randomUUID()
  await db.smbApplication.create({ data: { accountId, organizationId: org.id, business: 'Overview shop' } })
  const hour = 3_600_000
  async function booking(status: string, from: number, to: number, budget: bigint, spent = 0n) {
    return db.radiusBooking.create({ data: {
      accountId, organizationId: org.id, creativeId: randomUUID(), latitude: 12, longitude: 77, radiusMeters: 500,
      startsAt: new Date(Date.now() + from), endsAt: new Date(Date.now() + to),
      budgetPaise: budget, spentPaise: spent, pricePaise: 100, status,
    } })
  }
  const active = await booking('LIVE', -hour, hour, 9007199254740993n, 200n)
  await booking('LIVE', hour, 2 * hour, 1000n)
  await booking('PAUSED', -hour, hour, 1000n)
  await booking('LIVE', -2 * hour, -hour, 1000n)
  await booking('PENDING', -hour, hour, 1000n)
  await booking('PENDING', -2 * hour, -hour, 1000n)
  await booking('REJECTED', -hour, hour, 1000n)

  const screen = randomUUID()
  const permit = (displayId: string, completed: boolean, expiresAt = new Date(Date.now() + hour)) => ({
    requestId: randomUUID(), bookingId: active.id, accountId, displayId, shiftId: randomUUID(), fixId: randomUUID(),
    pricePaise: 100, durationSeconds: 5, checksum: 'a'.repeat(64), issuedAt: new Date(), expiresAt,
    ...(completed && { eventId: randomUUID(), completedAt: new Date(), receivedAt: new Date() }),
  })
  // More completed plays than the recent-permit window, so totals cannot come from it.
  await db.radiusPermit.createMany({ data: [
    ...Array.from({ length: 101 }, () => permit(screen, true)),
    permit(randomUUID(), true),
    permit(randomUUID(), false),
    permit(randomUUID(), false, new Date(Date.now() - 1000)),
  ] })
  process.env.OORO_RADIUS_POLICY = JSON.stringify({
    latitude: 12, longitude: 77, version: 3, allocation: 'EMPTY_PRIMARY_ONLY', billing: 'COMPLETED_PLAY', overlap: 'OLDEST_FIRST',
    entryMarginMeters: 15, coverageMeters: 3000, radii: [500], pricePaise: 100, maxAgeSeconds: 30, maxAccuracyMeters: 20,
  })

  const response = await get(admin)
  assert.equal(response.statusCode, 200, response.body)
  const data = response.json().data
  assert.equal(data.deliveries.length, 100)
  assert.equal(data.policy.version, 3)
  assert.equal(data.policy.pricePaise, 100)
  const delta = (key: string) => data.counts[key] - before.counts[key]
  assert.deepEqual(
    ['active', 'scheduled', 'paused', 'completed', 'pending', 'expired', 'rejected'].map(delta),
    [1, 1, 1, 1, 1, 1, 1],
  )
  assert.equal(
    BigInt(data.totals.budgetPaise) - BigInt(before.totals.budgetPaise),
    9007199254740993n + 3000n,
  )
  assert.equal(data.totals.bookings - before.totals.bookings, 7)
  assert.equal(data.totals.pendingApplications - before.totals.pendingApplications, 1)
  const proof = data.proof.find((p: { bookingId: string }) => p.bookingId === active.id)
  assert.equal(proof.plays, 102)
  assert.equal(proof.chargedPaise, '10200')
  assert.equal(proof.screens, 2)
  assert.equal(proof.reservedPaise, '100')
  assert.ok(proof.lastCompletedAt)
  assert.equal(data.organizations.find((o: { id: string }) => o.id === org.id).name, 'Overview Brand')
  assert.equal(typeof data.screens.radiusCapable, 'number')
  assert.equal(typeof data.screens.online, 'number')
})
