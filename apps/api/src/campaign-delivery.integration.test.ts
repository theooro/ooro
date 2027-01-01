import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { campaignDelivery, retryDelivery } from './domain/campaign-delivery.js'
import { prisma as db } from './prisma.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true'

test('the control centre classifies every assigned screen and retries each at most once', { skip: !enabled }, async (t) => {
  // Classification must not depend on the server's time zone, so give this disposable database
  // one that is not UTC. It applies to connections opened afterwards, including the app's.
  const admin = new PrismaClient()
  const [{ name }] = await admin.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`
  await admin.$executeRawUnsafe(`ALTER DATABASE "${name}" SET timezone TO 'Asia/Kolkata'`)
  t.after(async () => { await admin.$executeRawUnsafe(`ALTER DATABASE "${name}" RESET timezone`); await admin.$disconnect() })
  const run = randomUUID().slice(0, 8)
  const now = new Date()
  const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000)
  const campaign = await db.campaign.create({ data: { name: `Delivery ${run}`, status: 'ACTIVE' } })
  const screen = async (name: string, data: Record<string, unknown> = {}) => {
    const display = await db.display.create({ data: { deviceId: `${run}-${name}`, name: `${run} ${name}`, state: 'PLAYING', pairingStatus: 'PAIRED', supportsDeliveryQuota: true, lastHeartbeatAt: ago(10), ...data } })
    await db.displayCampaignAssignment.create({ data: { displayId: display.id, campaignId: campaign.id } })
    return display
  }
  const command = (displayId: string, status: string, extra: Record<string, unknown> = {}) => db.displayCommand.create({ data: { displayId, commandType: 'SYNC_MANIFEST', status, ...extra } })

  const delivering = await screen('a-delivering', { manifestVersion: 7 })
  await db.proofOfPlay.create({ data: { proofId: `p-${run}`, displayId: delivering.id, campaignId: campaign.id, playbackStartedAt: ago(30), expectedDuration: 10, playbackCompleted: true, status: 'VALID' } })
  await command(delivering.id, 'ACKNOWLEDGED', { acknowledgedAt: ago(100), createdAt: ago(120) })
  await screen('b-silent', { lastHeartbeatAt: null })
  await screen('c-offline', { lastHeartbeatAt: ago(3600) })
  const failed = await screen('d-failed')
  await command(failed.id, 'FAILED', { error: 'ASSET_DOWNLOAD_FAILED' })
  const pending = await screen('e-pending')
  await command(pending.id, 'QUEUED', { payload: { manifestVersion: 9 } })
  await screen('f-blocked', { state: 'BLOCKED' })
  await screen('g-quiet')
  const full = await screen('h-full')
  await db.displayHeartbeat.create({ data: { displayId: full.id, occurredAt: now, storageFree: 1n, storageTotal: 100n } })

  t.after(async () => {
    const ids = (await db.display.findMany({ where: { deviceId: { startsWith: run } }, select: { id: true } })).map(item => item.id)
    await db.proofOfPlay.deleteMany({ where: { displayId: { in: ids } } })
    await db.displayCommand.deleteMany({ where: { displayId: { in: ids } } })
    await db.displayCampaignAssignment.deleteMany({ where: { displayId: { in: ids } } })
    await db.displayHeartbeat.deleteMany({ where: { displayId: { in: ids } } })
    await db.display.deleteMany({ where: { id: { in: ids } } })
    await db.campaign.delete({ where: { id: campaign.id } })
    await db.$disconnect()
  })

  const all = await campaignDelivery(db, campaign.id, {}, now)
  assert.deepEqual(all.rows.map(row => row.state), ['DELIVERING', 'NEVER_CONNECTED', 'OFFLINE', 'SYNC_FAILED', 'SYNC_PENDING', 'NOT_ELIGIBLE', 'NO_RECENT_PLAY', 'LOW_STORAGE'])
  assert.equal(all.assigned, 8)
  assert.equal(all.rows[0].appliedManifest, 7)
  assert.ok(all.rows[0].lastSyncAt && all.rows[0].lastPlayedAt)
  assert.equal(all.rows[3].syncError, 'ASSET_DOWNLOAD_FAILED')
  assert.equal(all.rows[4].desiredManifest, 9)

  const problems = await campaignDelivery(db, campaign.id, { state: 'PROBLEMS', take: 2, skip: 2 }, now)
  assert.equal(problems.matching, 6)
  assert.deepEqual(problems.rows.map(row => row.state), ['SYNC_FAILED', 'NOT_ELIGIBLE'])

  // A screen that has started the sync is still pending, so it is not sent a second one.
  await db.displayCommand.updateMany({ where: { displayId: pending.id }, data: { status: 'PROCESSING' } })
  const syncing = (await campaignDelivery(db, campaign.id, {}, now)).rows[4]
  assert.deepEqual([syncing.state, syncing.desiredManifest], ['SYNC_PENDING', 9])

  // Outside its window a campaign is not expected to be playing.
  await db.campaign.update({ where: { id: campaign.id }, data: { startsAt: new Date(now.getTime() + 86_400_000) } })
  assert.equal((await campaignDelivery(db, campaign.id, {}, now)).counts.NO_RECENT_PLAY, undefined)
  await db.campaign.update({ where: { id: campaign.id }, data: { startsAt: null } })

  // Silent, offline, failed, quiet and full are retried; the blocked screen is not.
  assert.equal(await retryDelivery(db, campaign.id, { state: 'PROBLEMS' }, now), 5)
  assert.equal(await retryDelivery(db, campaign.id, { state: 'PROBLEMS' }, now), 0)
  // A named screen that already has a sync waiting is left alone.
  assert.equal(await retryDelivery(db, campaign.id, { displayIds: [pending.id, delivering.id] }, now), 1)
})
