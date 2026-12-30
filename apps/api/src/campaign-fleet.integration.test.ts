import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { campaignFleet } from './domain/campaign-fleet.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('a client sees only the booked vehicles of one campaign, with no location or driver data', { skip: !enabled }, async () => {
  const suffix = randomUUID().slice(0, 12)
  const now = new Date()
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic fleet ${suffix}`, status: 'ACTIVE' } })
  const other = await prisma.campaign.create({ data: { name: `Synthetic other ${suffix}`, status: 'ACTIVE' } })
  const account = await prisma.user.create({ data: { name: 'Secret Driver', phone: `fleet-${suffix}`, role: 'DRIVER' } })
  const driver = await prisma.driver.create({ data: { userId: account.id } })
  const vehicles = await Promise.all(['A', 'B', 'C', 'D', 'E'].map(letter => prisma.vehicle.create({ data: { driverId: driver.id, type: 'AUTO', registrationNumber: `${letter}-${suffix}`, manufacturer: 'A', model: 'B' } })))
  const screen = (index: number, data: object) => prisma.display.create({ data: { deviceId: `fleet-${suffix}-${index}`, name: 'Secret Driver auto', vehicleId: vehicles[index]!.id, lastLatitude: 12.3456789, lastLongitude: 77.7654321, state: 'ONLINE', ...data } })
  const playing = await screen(0, { lastHeartbeatAt: now, currentCampaignId: campaign.id })
  const ready = await screen(1, { lastHeartbeatAt: now, currentCampaignId: other.id })
  const offline = await screen(2, { lastHeartbeatAt: new Date(now.getTime() - 3_600_000), currentCampaignId: campaign.id })
  const broken = await screen(3, { lastHeartbeatAt: now, state: 'MAINTENANCE' })
  const elsewhere = await screen(4, { lastHeartbeatAt: now })
  const screens = [playing, ready, offline, broken, elsewhere]
  try {
    for (const item of screens.slice(0, 4)) await prisma.displayCampaignAssignment.create({ data: { campaignId: campaign.id, displayId: item.id } })
    await prisma.displayCampaignAssignment.create({ data: { campaignId: other.id, displayId: elsewhere.id } })
    const proof = (displayId: string, campaignId: string, status: string) => prisma.proofOfPlay.create({ data: { proofId: randomUUID(), displayId, campaignId, playbackStartedAt: now, expectedDuration: 6, playbackCompleted: true, status } })
    await proof(playing.id, campaign.id, 'VALID')
    await proof(playing.id, campaign.id, 'VALID')
    await proof(playing.id, campaign.id, 'REJECTED')
    await proof(playing.id, other.id, 'VALID')

    const fleet = await campaignFleet(prisma, campaign.id, now)
    assert.deepEqual([fleet.booked, fleet.playing, fleet.offline, fleet.unavailable], [4, 1, 1, 1])
    assert.deepEqual(fleet.screens.map(item => [item.vehicle, item.state, item.validPlays]), [[`A-${suffix}`, 'PLAYING', 2], [`B-${suffix}`, 'ONLINE', 0], [`C-${suffix}`, 'OFFLINE', 0], [`D-${suffix}`, 'UNAVAILABLE', 0]])
    // Timestamps are removed first: the seconds of one can read like the latitude ("...:12.345Z").
    assert.doesNotMatch(JSON.stringify(fleet).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, ''), /Secret|12\.34|77\.76|latitude|phone|deviceId/i)
    assert.equal(JSON.stringify(fleet).includes(elsewhere.id.slice(0, 8)), false)
  } finally {
    await prisma.proofOfPlay.deleteMany({ where: { displayId: { in: screens.map(item => item.id) } } })
    await prisma.campaign.deleteMany({ where: { id: { in: [campaign.id, other.id] } } })
    await prisma.display.deleteMany({ where: { id: { in: screens.map(item => item.id) } } })
    await prisma.vehicle.deleteMany({ where: { driverId: driver.id } })
    await prisma.driver.delete({ where: { id: driver.id } })
    await prisma.user.delete({ where: { id: account.id } })
  }
})
