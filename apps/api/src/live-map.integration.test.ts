import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_ADMIN_AUTH_INTEGRATION_TESTS === 'true' && /ooro_(test|map)/.test(process.env.DATABASE_URL ?? '')

test('live map lists every screen for device readers and never leaks GPS to other roles', { skip: !enabled }, async () => {
  const suffix = randomUUID()
  const tokens = new Map<string, string>()
  const userIds: string[] = []
  for (const role of ['OPERATIONS', 'FINANCE', 'SUPPORT'] as const) {
    const user = await prisma.user.create({ data: { phone: `map-${role}-${suffix}`, email: `map-${role}-${suffix}@example.test`, role, accountStatus: 'ACTIVE' } })
    userIds.push(user.id)
    tokens.set(role, (await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken)
  }
  const get = (url: string, role: string) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${tokens.get(role)}` } })
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic map campaign ${suffix}`, status: 'DRAFT', timezone: 'Asia/Kolkata', priority: 0 } })
  const old = new Date(Date.now() - 3 * 24 * 60 * 60_000)
  const stale = await prisma.display.create({ data: { deviceId: `map-stale-${suffix}`, name: 'Synthetic old GPS', lastLatitude: 12.9716, lastLongitude: 77.5946, lastLocationAt: old, currentCampaignId: campaign.id } })
  const silent = await prisma.display.create({ data: { deviceId: `map-silent-${suffix}`, name: 'Synthetic no GPS', currentCampaignId: 'not-a-uuid' } })
  const removed = await prisma.display.create({ data: { deviceId: `map-removed-${suffix}`, name: 'Synthetic removed', state: 'DELETED', lastLatitude: 12.9, lastLongitude: 77.5, lastLocationAt: new Date() } })
  try {
    // Percent-encoded paths reach the same handler and must get the same permission check.
    for (const url of ['/api/admin/displays/live-map', '/api/admin/displays/live%2Dmap', `/api/admin/displays/${stale.id}/location%2Dhistory`, `/api/admin/displays/${stale.id}/live%2Dstate`]) {
      for (const role of ['FINANCE', 'SUPPORT']) assert.equal((await get(url, role)).statusCode, 403, `${role} ${url}`)
      assert.equal((await get(url, 'OPERATIONS')).statusCode, 200, url)
    }
    const rows = (await get('/api/admin/displays/live-map', 'OPERATIONS')).json().data as Array<Record<string, unknown>>
    const oldRow = rows.find(row => row.id === stale.id)
    assert.equal(oldRow?.lastLocationAt, old.toISOString())
    assert.equal(oldRow?.campaignName, campaign.name)
    assert.equal(oldRow?.connectivity, 'NEVER_CONNECTED')
    const silentRow = rows.find(row => row.id === silent.id)
    assert.ok(silentRow, 'screens without GPS stay listed')
    assert.equal(silentRow.lastLatitude, null)
    assert.equal(silentRow.campaignName, null)
    assert.equal('deviceTokenHash' in silentRow, false)
    assert.equal(rows.some(row => row.id === removed.id), false, 'removed screens and their last position are not shown')
  } finally {
    await prisma.display.deleteMany({ where: { id: { in: [stale.id, silent.id, removed.id] } } })
    await prisma.campaign.delete({ where: { id: campaign.id } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  }
})
