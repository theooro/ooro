import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { applyCampaignScreens, CampaignPublishError, type PublishRequest } from './domain/campaign-publish.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('publishing reaches exactly the chosen screens', { skip: !enabled }, async (t) => {
  const suffix = randomUUID()
  await prisma.display.createMany({ data: Array.from({ length: 100 }, (_, index) => ({ deviceId: `publish-${suffix}-${index}`, name: `Synthetic screen ${index}`, state: 'ONLINE', supportsDeliveryQuota: true })) })
  const screens = (await prisma.display.findMany({ where: { deviceId: { startsWith: `publish-${suffix}-` } }, orderBy: { deviceId: 'asc' }, select: { id: true } })).map(item => item.id)
  const campaigns: string[] = []
  const newCampaign = async () => {
    const campaign = await prisma.campaign.create({ data: { name: `Synthetic publish ${suffix}`, status: 'APPROVED' } })
    campaigns.push(campaign.id)
    return campaign.id
  }
  const publish = async (campaignId: string, request: Partial<PublishRequest>, expectedUpdatedAt?: Date) => {
    const read = expectedUpdatedAt ?? (await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).updatedAt
    return prisma.$transaction(tx => applyCampaignScreens(tx, { campaignId, expectedUpdatedAt: read, activating: false, live: false, contentChanged: false, ...request }))
  }
  const active = async (campaignId: string) => (await prisma.displayCampaignAssignment.findMany({ where: { campaignId, active: true }, select: { displayId: true } })).map(item => item.displayId).sort()
  const commands = (campaignId: string) => prisma.displayCommand.findMany({ where: { payload: { path: ['campaignId'], equals: campaignId } }, select: { id: true, displayId: true } })
  const revisions = async (campaignId: string) => (await prisma.displayCampaignAssignment.findMany({ where: { campaignId }, orderBy: { displayId: 'asc' }, select: { offlineQuotaRevision: true } })).map(item => item.offlineQuotaRevision)
  const rejects = (promise: Promise<unknown>, code: string) => assert.rejects(promise, (error: unknown) => error instanceof CampaignPublishError && error.code === code)
  try {
    const [a, b, c] = [await newCampaign(), await newCampaign(), await newCampaign()]
    await publish(a, { screenIds: screens.slice(0, 20), activating: true, live: true })
    await publish(b, { screenIds: screens.slice(0, 50), activating: true, live: true })
    await publish(c, { screenIds: [...screens, ...screens.slice(0, 5)], activating: true, live: true })

    await t.test('campaigns coexist with exactly their own screens', async () => {
      assert.deepEqual(await active(a), screens.slice(0, 20).sort())
      assert.equal((await active(b)).length, 50)
      assert.equal((await active(c)).length, 100)
      assert.equal((await commands(a)).length, 20)
    })
    await t.test('publishing the same selection again changes nothing', async () => {
      const before = await revisions(a)
      const result = await publish(a, { screenIds: screens.slice(0, 20), live: true })
      assert.equal(result.notified, 0)
      assert.deepEqual(await revisions(a), before)
      assert.equal((await commands(a)).length, 20)
    })
    await t.test('swapping a screen tells the removed and the added screen only', async () => {
      const before = new Set((await commands(a)).map(item => item.id))
      const result = await publish(a, { screenIds: [...screens.slice(1, 20), screens[60]!], live: true })
      assert.deepEqual([result.added, result.removed, result.notified], [1, 1, 2])
      const addedCommands = (await commands(a)).filter(item => !before.has(item.id)).map(item => item.displayId).sort()
      assert.deepEqual(addedCommands, [screens[0], screens[60]].sort())
    })
    await t.test('a broken assigned screen does not block pausing', async () => {
      await prisma.display.update({ where: { id: screens[5]! }, data: { state: 'MAINTENANCE' } })
      const result = await publish(a, { screenIds: await active(a), contentChanged: true })
      assert.equal(result.notified, 20)
    })
    await t.test('adding an unavailable screen is refused by name and writes nothing', async () => {
      const before = await active(b)
      await publish(b, { screenIds: before.filter(id => id !== screens[5]) })
      await assert.rejects(publish(b, { screenIds: [screens[5]!, screens[70]!] }), (error: unknown) =>
        error instanceof CampaignPublishError && error.code === 'DISPLAY_NOT_ELIGIBLE' && error.rejected.length === 1 && error.rejected[0]!.id === screens[5] && error.rejected[0]!.reason === 'MAINTENANCE')
      assert.equal((await active(b)).length, 49)
    })
    await t.test('going live with no usable screen is refused', async () => {
      await rejects(publish(b, { screenIds: [], activating: true, live: true }), 'DELIVERY_TARGET_REQUIRED')
    })
    await t.test('a page loaded before someone else paused or retargeted cannot undo it', async () => {
      const e = await newCampaign()
      await publish(e, { screenIds: screens.slice(40, 45) })
      const loaded = { status: 'APPROVED', screenIds: screens.slice(40, 45) }
      await publish(e, { screenIds: screens.slice(40, 43) })
      await rejects(publish(e, { screenIds: screens.slice(40, 45), expected: loaded }), 'CAMPAIGN_CHANGED')
      await prisma.campaign.update({ where: { id: e }, data: { status: 'PAUSED' } })
      await rejects(publish(e, { expected: { status: 'APPROVED' } }), 'CAMPAIGN_CHANGED')
      await publish(e, { expected: { status: 'PAUSED', screenIds: [...screens.slice(40, 43)].reverse() } })
    })
    await t.test('two operators saving at once cannot merge their selections', async () => {
      const d = await newCampaign()
      const read = (await prisma.campaign.findUniqueOrThrow({ where: { id: d } })).updatedAt
      const results = await Promise.allSettled([publish(d, { screenIds: screens.slice(10, 20) }, read), publish(d, { screenIds: screens.slice(30, 40) }, read)])
      assert.deepEqual(results.map(item => item.status).sort(), ['fulfilled', 'rejected'])
      const failed = results.find(item => item.status === 'rejected') as PromiseRejectedResult
      assert.equal((failed.reason as CampaignPublishError).code, 'CAMPAIGN_CHANGED')
      assert.equal((await active(d)).length, 10)
    })
  } finally {
    await prisma.campaign.deleteMany({ where: { id: { in: campaigns } } })
    await prisma.display.deleteMany({ where: { id: { in: screens } } })
  }
})

test('offer QR publication validates actual per-screen resolution and refuses the complete change atomically', { skip: !enabled }, async () => {
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic resolution ${randomUUID()}`, status: 'APPROVED', metadata: { presentationLayout: 'FOUR_ZONE_V3' } } })
  const displays = await prisma.display.createManyAndReturn({ data: [1280, 1024].map(width => ({ deviceId: randomUUID(), name: `Synthetic ${width}`, state: 'READY', supportsDeliveryQuota: true, supportsSponsoredSlot: true })) })
  try {
    for (const [index, display] of displays.entries()) await prisma.managedDevice.create({ data: { displayId: display.id, enrollmentStatus: 'ENROLLED', capabilities: { display: { widthPx: index === 0 ? 1280 : 1024, heightPx: index === 0 ? 720 : 600, densityDpi: 160 } }, lastSeenAt: new Date() } })
    const publish = (ids: string[], live = true) => prisma.$transaction(tx => applyCampaignScreens(tx, { campaignId: campaign.id, screenIds: ids, activating: live, live, contentChanged: true }))
    await assert.rejects(publish(displays.map(display => display.id)), (error: unknown) => error instanceof CampaignPublishError && error.rejected.some(row => row.id === displays[1]!.id && row.reason === 'OFFER_QR_RESOLUTION_UNSUPPORTED'))
    assert.equal(await prisma.displayCampaignAssignment.count({ where: { campaignId: campaign.id } }), 0)
    await publish([displays[0]!.id])
    await prisma.managedDevice.update({ where: { displayId: displays[0]!.id }, data: { lastSeenAt: new Date(Date.now() - 16 * 60000) } })
    await assert.rejects(publish([displays[0]!.id]), (error: unknown) => error instanceof CampaignPublishError && error.rejected[0]?.reason === 'RESOLUTION_REPORT_STALE')
    await publish([], false) // A stale device never prevents removing delivery.
  } finally {
    await prisma.campaign.delete({ where: { id: campaign.id } })
    await prisma.display.deleteMany({ where: { id: { in: displays.map(display => display.id) } } })
  }
})

test('raw manifest sync insertion stores UTC timestamps on a non-UTC database connection', { skip: !enabled }, async () => {
  const display = await prisma.display.create({ data: { deviceId: randomUUID(), name: 'Synthetic timezone check', state: 'READY', supportsDeliveryQuota: true } })
  const campaign = await prisma.campaign.create({ data: { name: `Synthetic timezone ${randomUUID()}`, status: 'APPROVED' } })
  try {
    await prisma.displayCampaignAssignment.create({ data: { displayId: display.id, campaignId: campaign.id } })
    const before = Date.now()
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Kolkata'`
      await applyCampaignScreens(tx, { campaignId: campaign.id, activating: false, live: false, contentChanged: true })
    })
    const command = await prisma.displayCommand.findFirstOrThrow({ where: { displayId: display.id, commandType: 'SYNC_MANIFEST' }, orderBy: { createdAt: 'desc' } })
    assert.ok(command.createdAt.getTime() >= before - 1000 && command.createdAt.getTime() <= Date.now() + 1000, 'a sync command must be eligible now in UTC, not delayed by the session timezone')
  } finally {
    await prisma.campaign.delete({ where: { id: campaign.id } })
    await prisma.display.delete({ where: { id: display.id } })
  }
})
