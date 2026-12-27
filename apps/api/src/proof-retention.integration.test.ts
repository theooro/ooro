import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { app } from './server.js'
import { hashSecret } from './http.js'
import { campaignFleet } from './domain/campaign-fleet.js'
import { playTotals } from './domain/proof-totals.js'
import { aggregateDay, archiveDay, pruneArchivedEvents, pruneArchivedProofs, reconcileArchives, restoreArchive, retentionPolicy, verifyArchive, type ArchiveStore } from './domain/proof-retention.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('retention configuration refuses short periods and deletes nothing unless told to', () => {
  assert.throws(() => retentionPolicy({}))
  assert.throws(() => retentionPolicy({ OORO_PROOF_RETENTION_DAYS: '29' }))
  assert.equal(retentionPolicy({ OORO_PROOF_RETENTION_DAYS: '90' }).deleteEvents, false)
})

test('a day is totalled, archived, pruned of duplicated telemetry and restored without changing a report', { skip: !enabled }, async (t) => {
  const objects = new Map<string, Buffer>()
  const store: ArchiveStore = { put: async (key, body) => { assert.ok(!objects.has(key), 'objects are never overwritten'); objects.set(key, body) }, get: async key => objects.get(key)! }
  // A day no other test writes to.
  const day = new Date(Date.UTC(2001, 0, 1) + Math.floor(Math.random() * 5000) * 86_400_000)
  const at = (seconds: number) => new Date(day.getTime() + seconds * 1000)
  const display = await prisma.display.create({ data: { deviceId: `archive-${randomUUID()}`, name: 'Synthetic archive screen' } })
  const campaignId = randomUUID()
  const add = async (seconds: number, status = 'VALID') => {
    const proofId = randomUUID()
    await prisma.proofOfPlay.create({ data: { proofId, displayId: display.id, campaignId, playbackStartedAt: at(seconds), expectedDuration: 10, actualDuration: 10, playbackCompleted: true, status } })
    await prisma.playbackEvent.create({ data: { eventId: proofId, displayId: display.id, campaignId, eventType: 'CREATIVE_COMPLETED', occurredAt: at(seconds) } })
  }
  for (let index = 0; index < 5; index++) await add(index * 3600)
  await add(30, 'INVALID')
  await prisma.playbackEvent.create({ data: { eventId: randomUUID(), displayId: display.id, campaignId, eventType: 'PLAY_FAILED', occurredAt: at(10) } })
  t.after(async () => {
    await prisma.proofArchive.deleteMany({ where: { day } })
    await prisma.proofHourlyAggregate.deleteMany({ where: { displayId: display.id } })
    await prisma.playbackEvent.deleteMany({ where: { displayId: display.id } })
    await prisma.proofOfPlay.deleteMany({ where: { displayId: display.id } })
    await prisma.display.delete({ where: { id: display.id } })
  })
  const report = () => prisma.proofOfPlay.groupBy({ by: ['status'], where: { displayId: display.id }, _count: true, _sum: { actualDuration: true }, orderBy: { status: 'asc' } })
  const events = () => prisma.playbackEvent.count({ where: { displayId: display.id } })
  const before = await report()

  await aggregateDay(prisma, day); await aggregateDay(prisma, day)
  const totals = await prisma.proofHourlyAggregate.aggregate({ where: { displayId: display.id }, _sum: { plays: true, actualSeconds: true } })
  assert.equal(totals._sum.plays, 6)
  assert.equal(totals._sum.actualSeconds, 60n)

  assert.equal((await archiveDay(prisma, store, day)).length, 1)
  assert.equal((await archiveDay(prisma, store, day)).length, 0, 'an unchanged day is not exported twice')
  const [first] = await prisma.proofArchive.findMany({ where: { day } })
  await verifyArchive(prisma, store, first!.id)

  const off = retentionPolicy({ OORO_PROOF_RETENTION_DAYS: '30' }), on = retentionPolicy({ OORO_PROOF_RETENTION_DAYS: '30', OORO_PRUNE_PLAYBACK_EVENTS: 'true' })
  assert.deepEqual(await pruneArchivedEvents(prisma, store, first!.id, off), { eligible: 6, deleted: 0 })
  assert.deepEqual(await pruneArchivedEvents(prisma, store, first!.id, on, at(86_400)), { eligible: 0, deleted: 0 }, 'too recent to touch')
  assert.equal(await events(), 7)

  const good = objects.get(first!.objectKey)!
  objects.set(first!.objectKey, Buffer.concat([good, Buffer.from('x')]))
  await assert.rejects(pruneArchivedEvents(prisma, store, first!.id, on), /Checksum/)
  assert.equal(await events(), 7, 'a damaged archive removes nothing')
  objects.set(first!.objectKey, good)

  assert.deepEqual(await pruneArchivedEvents(prisma, store, first!.id, on), { eligible: 6, deleted: 6 })
  assert.equal(await events(), 1, 'the failure event stays')
  assert.deepEqual(await report(), before)

  await add(7)
  assert.equal((await archiveDay(prisma, store, day)).length, 1, 'a late proof gets a new revision')
  assert.equal(await prisma.proofArchive.count({ where: { day } }), 2)

  await prisma.playbackEvent.deleteMany({ where: { displayId: display.id } })
  await prisma.proofOfPlay.deleteMany({ where: { displayId: display.id } })
  for (const archive of await prisma.proofArchive.findMany({ where: { day }, orderBy: { revision: 'asc' } })) await restoreArchive(prisma, store, archive.id)
  assert.equal(await prisma.proofOfPlay.count({ where: { displayId: display.id } }), 7)
  assert.equal(await events(), 7, 'completed events come back from whichever revision holds them')
})

test('archived proofs leave the database without changing a report, and cannot be stored or billed again', { skip: !enabled }, async () => {
  const objects = new Map<string, Buffer>()
  const store: ArchiveStore = { put: async (key, body) => { objects.set(key, body) }, get: async key => objects.get(key)! }
  const day = new Date(Date.UTC(2002, 0, 1) + Math.floor(Math.random() * 5000) * 86_400_000)
  const token = randomUUID()
  const display = await prisma.display.create({ data: { deviceId: `prune-${token}`, name: 'Synthetic prune screen', deviceTokenHash: hashSecret(token) } })
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic prune ${token}` } })
  const ids = Array.from({ length: 6 }, () => randomUUID())
  for (const [index, proofId] of ids.entries()) await prisma.proofOfPlay.create({ data: { proofId, displayId: display.id, campaignId: campaign.id, playbackStartedAt: new Date(day.getTime() + index * 3_600_000), playbackEndedAt: new Date(day.getTime() + index * 3_600_000 + 10_000), expectedDuration: 10, actualDuration: 10, playbackCompleted: true, status: index === 5 ? 'REJECTED' : 'VALID' } })
  // A ride whose incentive is not yet paid keeps its evidence.
  const driver = await prisma.driver.create({ data: { user: { create: {} } } })
  const ride = await prisma.ride.create({ data: { driverId: driver.id, provider: 'OORO_NATIVE', source: 'SYNTHETIC', state: 'COMPLETED' } })
  await prisma.proofOfPlay.update({ where: { proofId: ids[0]! }, data: { rideId: ride.id } })
  const pending = await prisma.earningEntry.create({ data: { driverId: driver.id, rideId: ride.id, type: 'AD_INCENTIVE', amountMinor: 1n } })

  const report = async () => [await playTotals(prisma, { campaignId: campaign.id, status: 'VALID' }), await campaignFleet(prisma, campaign.id).then(fleet => fleet.screens.map(screen => screen.validPlays))]
  await prisma.displayCampaignAssignment.create({ data: { campaignId: campaign.id, displayId: display.id } })
  const before = await report()
  assert.equal((before[0] as { plays: number }).plays, 5)

  await archiveDay(prisma, store, day)
  const [archive] = await prisma.proofArchive.findMany({ where: { day } })
  const off = retentionPolicy({ OORO_PROOF_RETENTION_DAYS: '30' }), on = retentionPolicy({ OORO_PROOF_RETENTION_DAYS: '30', OORO_PRUNE_PROOFS: 'true' })
  assert.deepEqual(await pruneArchivedProofs(prisma, store, archive!.id, off), { eligible: 5, deleted: 0 })
  const good = objects.get(archive!.objectKey)!
  objects.set(archive!.objectKey, Buffer.from('damaged'))
  await assert.rejects(pruneArchivedProofs(prisma, store, archive!.id, on), /Checksum/)
  objects.set(archive!.objectKey, good)
  assert.deepEqual(await pruneArchivedProofs(prisma, store, archive!.id, on), { eligible: 5, deleted: 5 })
  assert.deepEqual(await pruneArchivedProofs(prisma, store, archive!.id, on), { eligible: 5, deleted: 0 }, 'a repeat counts nothing twice')
  assert.equal(await prisma.proofOfPlay.count({ where: { displayId: display.id } }), 1)
  assert.deepEqual(await report(), before)
  assert.deepEqual(await reconcileArchives(prisma), { balanced: true })

  // The screen sends an archived proof again, with a different time: acknowledged, not stored.
  const resend = await app.inject({ method: 'POST', url: '/api/device/proof-of-play', headers: { authorization: `Bearer ${token}` }, payload: { events: [{ eventId: ids[1], campaignId: campaign.id, startedAt: new Date().toISOString(), expectedDuration: 10, actualDuration: 10, playbackCompleted: true }] } })
  assert.deepEqual(resend.json().data.acceptedEventIds, [ids[1]])
  assert.equal(await prisma.proofOfPlay.count({ where: { proofId: ids[1] } }), 0)

  await restoreArchive(prisma, store, archive!.id)
  assert.equal(await prisma.proofOfPlay.count({ where: { displayId: display.id } }), 6)
  assert.deepEqual(await report(), before, 'restored rows are not counted twice')
  assert.deepEqual(await reconcileArchives(prisma), { balanced: true })

  await prisma.earningEntry.delete({ where: { id: pending.id } })
  await prisma.proofOfPlay.deleteMany({ where: { displayId: display.id } })
  await prisma.proofArchive.deleteMany({ where: { day } })
})
