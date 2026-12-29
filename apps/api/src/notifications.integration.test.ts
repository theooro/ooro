import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { utcDatabaseUrl } from './domain/database-url.js'
import { listNotifications, markRead, sweepNotifications } from './domain/notifications.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true'

test('alerts are raised once, separated by audience, updated, resolved and marked read per reader', { skip: !enabled }, async (t) => {
  const db = new PrismaClient({ datasourceUrl: utcDatabaseUrl(process.env.DATABASE_URL) })
  const run = randomUUID().slice(0, 8)
  const now = new Date()
  const userId = randomUUID()
  const campaign = await db.campaign.create({ data: { name: `Alerts ${run}`, status: 'ACTIVE', userId, commercialFundingStatus: 'PAID', endsAt: new Date(now.getTime() + 86_400_000) } })
  await db.creative.create({ data: { campaignId: campaign.id, name: `Creative ${run}`, type: 'IMAGE' } })
  await db.auditLog.create({ data: { action: 'CAMPAIGN_PAYMENT_RECORDED', entityType: 'Campaign', entityId: campaign.id } })
  const display = await db.display.create({ data: { deviceId: `alert-${run}`, name: `Alert ${run}`, state: 'PLAYING', pairingStatus: 'PAIRED', supportsDeliveryQuota: true, lastHeartbeatAt: new Date(now.getTime() - 3_600_000) } })
  await db.displayCampaignAssignment.create({ data: { displayId: display.id, campaignId: campaign.id } })
  t.after(async () => {
    await db.displayCampaignAssignment.deleteMany({ where: { campaignId: campaign.id } })
    await db.display.delete({ where: { id: display.id } })
    await db.campaign.delete({ where: { id: campaign.id } })
    await db.$disconnect()
  })
  const mine = async (audience: string) => (await db.notification.findMany({ where: { campaignId: campaign.id, audience }, orderBy: { type: 'asc' } })).map(item => item.type)

  await sweepNotifications(db, { now })
  await sweepNotifications(db, { now })
  assert.deepEqual(await mine('STAFF'), ['CAMPAIGN_ENDING', 'CREATIVE_SUBMITTED', 'SCREEN_OUTAGE'])
  assert.deepEqual(await mine('CLIENT'), ['CAMPAIGN_ENDING', 'CAMPAIGN_LIVE', 'PAYMENT_CONFIRMED'])

  const outage = () => db.notification.findMany({ where: { campaignId: campaign.id, type: 'SCREEN_OUTAGE' } })
  await db.display.update({ where: { id: display.id }, data: { lastHeartbeatAt: now } })
  await sweepNotifications(db, { now })
  assert.ok((await outage())[0].resolvedAt)
  // Dropping again within the hour reopens the same alert rather than raising another.
  await db.display.update({ where: { id: display.id }, data: { lastHeartbeatAt: new Date(now.getTime() - 3_600_000) } })
  await sweepNotifications(db, { now })
  assert.deepEqual((await outage()).map(item => item.resolvedAt), [null])

  // A campaign activated long ago is announced when its start date arrives.
  await db.notification.deleteMany({ where: { campaignId: campaign.id, type: 'CAMPAIGN_LIVE' } })
  await db.$executeRaw`UPDATE "Campaign" SET "updatedAt" = ${new Date(now.getTime() - 30 * 86_400_000)}, "startsAt" = ${new Date(now.getTime() - 60_000)} WHERE id = ${campaign.id}::uuid`
  await sweepNotifications(db, { now })
  assert.ok((await mine('CLIENT')).includes('CAMPAIGN_LIVE'))
  // The review reminder closes once the creative is handled.
  await db.creative.updateMany({ where: { campaignId: campaign.id }, data: { status: 'APPROVED' } })
  await sweepNotifications(db, { now })
  assert.ok((await db.notification.findFirstOrThrow({ where: { campaignId: campaign.id, type: 'CREATIVE_SUBMITTED' } })).resolvedAt)

  const client = { audience: 'CLIENT', campaign: { userId } }
  const [first, second] = [randomUUID(), randomUUID()]
  assert.equal((await listNotifications(db, first, client)).unread, 3)
  const staffOnly = (await outage())[0].id
  assert.equal(await markRead(db, first, client, [staffOnly]), 0)
  assert.equal(await markRead(db, first, client), 3)
  assert.equal((await listNotifications(db, first, client)).unread, 0)
  assert.equal((await listNotifications(db, second, client)).unread, 3)
})
