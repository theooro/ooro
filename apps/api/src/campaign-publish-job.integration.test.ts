import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { cancelPublishJob, enqueuePublish, runPublishBatch, runPublishJobs, refusedScreensCsv } from './domain/campaign-publish-job.js'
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
    // The broken screen may fall in any batch, so count what the batch handled rather than what it added.
    const first = await prisma.campaignPublishJob.findUniqueOrThrow({ where: { id: job.id } })
    assert.deepEqual([first.status, first.processed, await assigned()], ['RUNNING', 500, 500 - first.rejected])
    await Promise.all([runPublishJobs(prisma, 500), runPublishJobs(prisma, 500)])
    const done = await prisma.campaignPublishJob.findUniqueOrThrow({ where: { id: job.id } })
    assert.deepEqual([done.status, done.processed, done.rejected], ['DONE', 2500, 1])
    assert.equal(await assigned(), 2499)
    assert.equal(await commands(), 2499, 'each screen is told once')

    await prisma.display.update({ where: { id: ids[2599]! }, data: { name: '=HYPERLINK("x")' } })
    let csv = ''
    for await (const chunk of refusedScreensCsv(prisma, job.id, 1)) csv += chunk
    const rows = csv.trim().split('\r\n')
    assert.equal(rows.length, 2, 'a heading and the one refused screen')
    assert.ok(rows[1]!.startsWith(`"'=HYPERLINK(""x"")","${ids[2599]}","MAINTENANCE",`), rows[1])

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

test('bulk publishing picks exactly the screens the editor filters show', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const user = await prisma.user.create({ data: { email: `bulk-${run}@example.test`, name: 'Driver', passwordHash: 'x', role: 'DRIVER' } })
  const driver = await prisma.driver.create({ data: { userId: user.id } })
  const vehicle = await prisma.vehicle.create({ data: { driverId: driver.id, type: 'AUTO', registrationNumber: `KA-${run}`, manufacturer: 'A', model: 'B', city: `City ${run}`, area: `Area ${run}` } })
  const screen = (suffix: string, extra: object = {}) => prisma.display.create({ data: { deviceId: `filter-${run}-${suffix}`, name: `Screen ${suffix}`, state: 'ONLINE', ...extra } })
  const auto = await screen('auto', { vehicleId: vehicle.id })
  const cab = await screen('cab', { vehicleId: vehicle.id, ownershipType: 'CAB_SCREEN' })
  const shop = await screen('shop', { inventoryConfig: { create: { city: `City ${run}` } } })
  const ids: string[] = [auto.id, cab.id, shop.id]
  const campaign = await prisma.campaign.create({ data: { name: `Filter ${run}`, status: 'DRAFT' } })
  const chosen = async (filter: { search?: string; screenType?: string }) => {
    const job = await enqueuePublish(prisma, { campaignId: campaign.id, ...filter })
    const targets = await prisma.campaignPublishTarget.findMany({ where: { jobId: job.id } })
    await cancelPublishJob(prisma, job.id)
    return targets.map(item => ids.indexOf(item.displayId)).sort()
  }
  try {
    assert.deepEqual(await chosen({ search: `Area ${run}` }), [0, 1])
    assert.deepEqual(await chosen({ search: `city ${run}` }), [0, 1, 2], 'a screen without a vehicle keeps its configured city')
    assert.deepEqual(await chosen({ search: `city ${run}`, screenType: 'CAB_SCREEN' }), [1])
    assert.deepEqual(await chosen({ search: `city ${run}`, screenType: 'AUTO_SCREEN' }), [0, 2], 'screens with no type are auto screens')
  } finally {
    await prisma.campaign.delete({ where: { id: campaign.id } })
    await prisma.display.deleteMany({ where: { id: { in: ids } } })
    await prisma.vehicle.delete({ where: { id: vehicle.id } })
    await prisma.user.delete({ where: { id: user.id } })
  }
})

test('a job that cannot be applied fails with its reason and does not block later jobs', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  // This screen has no sponsored slot, so a live sponsored campaign can never take it.
  const display = await prisma.display.create({ data: { deviceId: `stall-${run}`, name: `Stall ${run}`, state: 'ONLINE', supportsDeliveryQuota: true, supportsSponsoredSlot: false } })
  const sponsored = await prisma.campaign.create({ data: { name: `Stall sponsored ${run}`, status: 'APPROVED', deliverySlot: 'SPONSORED', commercialFundingStatus: 'INTERNAL_TEST' } })
  const ordinary = await prisma.campaign.create({ data: { name: `Stall ordinary ${run}`, status: 'APPROVED', commercialFundingStatus: 'INTERNAL_TEST' } })
  try {
    const first = await enqueuePublish(prisma, { campaignId: sponsored.id, search: `Stall ${run}` })
    const second = await enqueuePublish(prisma, { campaignId: ordinary.id, search: `Stall ${run}` })
    // Activated after the request was accepted.
    await prisma.campaign.update({ where: { id: sponsored.id }, data: { status: 'ACTIVE' } })
    await runPublishJobs(prisma)
    const failed = await prisma.campaignPublishJob.findUniqueOrThrow({ where: { id: first.id } })
    assert.equal(failed.status, 'FAILED')
    assert.match(failed.error ?? '', /sponsored ad would not play/i)
    assert.equal(await prisma.displayCampaignAssignment.count({ where: { campaignId: sponsored.id, active: true } }), 0, 'the refused batch is rolled back')
    assert.equal((await prisma.campaignPublishJob.findUniqueOrThrow({ where: { id: second.id } })).status, 'DONE')
  } finally {
    await prisma.campaign.deleteMany({ where: { id: { in: [sponsored.id, ordinary.id] } } })
    await prisma.display.delete({ where: { id: display.id } })
  }
})

test('a few screens can be swapped on a large campaign, and stopping it never waits on a publish', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const screens = Array.from({ length: 1503 }, (_, index) => ({ id: randomUUID(), deviceId: `swap-${run}-${index}`, name: `Swap ${run} ${index}`, state: 'ONLINE', supportsDeliveryQuota: true }))
  const ids: string[] = screens.map(item => item.id)
  await prisma.display.createMany({ data: screens })
  const campaign = await prisma.campaign.create({ data: { name: `Swap ${run}`, status: 'ACTIVE', commercialFundingStatus: 'INTERNAL_TEST' } })
  await prisma.displayCampaignAssignment.createMany({ data: ids.slice(0, 1500).map(displayId => ({ campaignId: campaign.id, displayId })) })
  const assigned = async () => new Set((await prisma.displayCampaignAssignment.findMany({ where: { campaignId: campaign.id, active: true }, select: { displayId: true } })).map(item => item.displayId))
  const apply = (request: object) => prisma.$transaction(tx => applyCampaignScreens(tx, { campaignId: campaign.id, activating: false, live: true, contentChanged: false, ...request }))
  try {
    const read = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })
    const result = await apply({ expectedUpdatedAt: read.updatedAt, addScreenIds: [ids[1500]], removeScreenIds: [ids[0], ids[1]] })
    assert.deepEqual([result.screens, result.added, result.removed], [1499, 1, 2])
    const now = await assigned()
    assert.deepEqual([now.size, now.has(ids[1500]!), now.has(ids[0]!)], [1499, true, false])

    // A publish batch has committed since the operator's request read the campaign.
    await assert.rejects(apply({ expectedUpdatedAt: read.updatedAt }), /changed|saved/i)
    const stopped = await apply({ live: false, status: 'PAUSED' })
    assert.equal(stopped.screens, 1499)
  } finally {
    await prisma.campaign.deleteMany({ where: { id: campaign.id } })
    await prisma.display.deleteMany({ where: { id: { in: ids } } })
  }
})

test('a job that keeps erroring is eventually failed instead of retried forever', { skip: !enabled }, async () => {
  const run = randomUUID().slice(0, 8)
  const display = await prisma.display.create({ data: { deviceId: `err-${run}`, name: `Err ${run}`, state: 'ONLINE', supportsDeliveryQuota: true } })
  const campaign = await prisma.campaign.create({ data: { name: `Err ${run}`, status: 'APPROVED', commercialFundingStatus: 'INTERNAL_TEST' } })
  // A database fault on this campaign only.
  await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION ooro_test_fault() RETURNS trigger AS $$ BEGIN IF NEW."campaignId" = '${campaign.id}' THEN RAISE EXCEPTION 'injected fault'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`)
  await prisma.$executeRawUnsafe('CREATE TRIGGER ooro_test_fault BEFORE INSERT ON "DisplayCampaignAssignment" FOR EACH ROW EXECUTE FUNCTION ooro_test_fault()')
  try {
    const job = await enqueuePublish(prisma, { campaignId: campaign.id, search: `Err ${run}` })
    for (let attempt = 1; attempt < 20; attempt++) await assert.rejects(runPublishBatch(prisma))
    assert.equal((await prisma.campaignPublishJob.findUniqueOrThrow({ where: { id: job.id } })).status, 'QUEUED')
    await assert.rejects(runPublishBatch(prisma))
    const failed = await prisma.campaignPublishJob.findUniqueOrThrow({ where: { id: job.id } })
    assert.equal(failed.status, 'FAILED')
    assert.match(failed.error ?? '', /repeated errors/i)
    assert.doesNotMatch(failed.error ?? '', /injected/, 'database messages are not shown to operators')
    assert.equal(await runPublishBatch(prisma), false)
  } finally {
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS ooro_test_fault ON "DisplayCampaignAssignment"')
    await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS ooro_test_fault')
    await prisma.campaign.deleteMany({ where: { id: campaign.id } })
    await prisma.display.delete({ where: { id: display.id } })
  }
})
