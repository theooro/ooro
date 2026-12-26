import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { cancelPublishJob, enqueuePublish, runPublishBatch, runPublishJobs } from './domain/campaign-publish-job.js'
import { applyCampaignScreens } from './domain/campaign-publish.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('publishing to every matching screen runs in batches, resumes, and never grows on its own', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const screens = Array.from({ length: 2600 }, (_, index) => ({ id: randomUUID(), deviceId: `job-${run}-${index}`, name: `Job ${run} ${index}`, supportsDeliveryQuota: true, state: index < 100 ? 'MAINTENANCE' : 'ONLINE' }))
  const ids: string[] = screens.map(item => item.id)
  await prisma.display.createMany({ data: screens })
  const campaign = await prisma.campaign.create({ data: { name: `Job ${run}`, status: 'ACTIVE', commercialFundingStatus: 'INTERNAL_TEST' } })
  const assigned = () => prisma.displayCampaignAssignment.count({ where: { campaignId: campaign.id, active: true } })
  const commands = () => prisma.displayCommand.count({ where: { displayId: { in: ids } } })
  try {
    const job = await enqueuePublish(prisma, { campaignId: campaign.id, search: `Job ${run}` })
    assert.equal(job.total, 2500)
    assert.equal(await assigned(), 0, 'nothing is assigned inside the request')
    await assert.rejects(enqueuePublish(prisma, { campaignId: campaign.id, search: `Job ${run}` }), /already being published/)
    // A screen added after the request is not part of it.
    const late = await prisma.display.create({ data: { deviceId: `job-${run}-late`, name: `Job ${run} late`, supportsDeliveryQuota: true, state: 'ONLINE' } })
    ids.push(late.id)
    // One screen breaks between the request and its batch.
    await prisma.display.update({ where: { id: ids[2599]! }, data: { state: 'MAINTENANCE' } })

    assert.equal(await runPublishBatch(prisma, 500), true)
    assert.equal(await assigned(), 500)
    await Promise.all([runPublishJobs(prisma, 500), runPublishJobs(prisma, 500)])
    const done = await prisma.campaignPublishJob.findUniqueOrThrow({ where: { id: job.id } })
    assert.deepEqual([done.status, done.processed, done.rejected], ['DONE', 2500, 1])
    assert.equal(await assigned(), 2499)
    assert.equal(await commands(), 2499, 'each screen is told once')

    const again = await enqueuePublish(prisma, { campaignId: campaign.id, search: `Job ${run}` })
    assert.equal(again.total, 1, 'only the screen added since is new')
    await cancelPublishJob(prisma, again.id)
    assert.equal(await runPublishBatch(prisma, 500), false)
    assert.equal(await assigned(), 2499)

    const stopped = await enqueuePublish(prisma, { campaignId: campaign.id, search: `Job ${run}` })
    await prisma.campaign.update({ where: { id: campaign.id }, data: { status: 'ARCHIVED' } })
    await runPublishJobs(prisma, 500)
    assert.equal((await prisma.campaignPublishJob.findUniqueOrThrow({ where: { id: stopped.id } })).status, 'CANCELLED')
    assert.equal(await assigned(), 2499)
  } finally {
    await prisma.campaign.deleteMany({ where: { id: campaign.id } })
    await prisma.display.deleteMany({ where: { id: { in: ids } } })
  }
})

test('activating and pausing do not depend on how many screens the campaign has', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const campaign = await prisma.campaign.create({ data: { name: `Large ${run}`, status: 'APPROVED', commercialFundingStatus: 'INTERNAL_TEST' } })
  await prisma.$executeRaw`INSERT INTO "Display" (id, "deviceId", name, state, "supportsDeliveryQuota", "createdAt", "updatedAt") SELECT gen_random_uuid(), ${`large-${run}-`} || n, 'Large', 'ONLINE', true, now(), now() FROM generate_series(1, 30000) n`
  await prisma.$executeRaw`INSERT INTO "DisplayCampaignAssignment" (id, "displayId", "campaignId") SELECT gen_random_uuid(), id, ${campaign.id}::uuid FROM "Display" WHERE "deviceId" LIKE ${`large-${run}-%`}`
  const commands = () => prisma.displayCommand.count({ where: { payload: { path: ['campaignId'], equals: campaign.id } } })
  const change = async (status: string, live: boolean, expected?: { status: string }) => {
    const before = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })
    return prisma.$transaction(async tx => {
      const publish = await applyCampaignScreens(tx, { campaignId: campaign.id, expectedUpdatedAt: before.updatedAt, activating: status === 'ACTIVE', live, contentChanged: true, status, expected })
      await tx.campaign.update({ where: { id: campaign.id }, data: { status } })
      return publish
    })
  }
  try {
    await assert.rejects(change('ACTIVE', true, { status: 'PAUSED' }), /changed since you opened it/)
    const activated = await change('ACTIVE', true, { status: 'APPROVED' })
    assert.deepEqual([activated.screens, activated.notified, await commands()], [30000, 30000, 30000])
    assert.equal(await prisma.displayCampaignAssignment.count({ where: { campaignId: campaign.id, unlimitedOfflineAuthorized: true, offlineQuotaRevision: { gt: 0 } } }), 30000)
    await change('PAUSED', false)
    assert.equal(await commands(), 60000)
  } finally {
    await prisma.campaign.delete({ where: { id: campaign.id } })
    await prisma.display.deleteMany({ where: { deviceId: { startsWith: `large-${run}-` } } })
  }
})
