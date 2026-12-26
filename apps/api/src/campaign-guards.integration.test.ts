import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { assertSponsoredPlacement, foreignAssetKeys, isOnlyCreativeOfLiveCampaign, sponsoredPlacementProblems } from './domain/campaign-guards.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

test('a client asset cannot be used for anyone else, even through a house campaign', { skip: !enabled }, async () => {
  const suffix = randomUUID().slice(0, 12)
  const orgs = await Promise.all(['a', 'b'].map(name => prisma.organization.create({ data: { name: `Guard ${name} ${suffix}`, type: 'BRAND', verificationStatus: 'VERIFIED' } })))
  const [userA, userB] = [randomUUID(), randomUUID()]
  const make = (name: string, data: object = {}) => prisma.campaign.create({ data: { name: `${name} ${suffix}`, status: 'DRAFT', ...data } })
  const campaignA = await make('a', { userId: userA, ownerEmail: `a-${suffix}@example.test`, metadata: { clientOrganizationId: orgs[0]!.id } })
  const campaignA2 = await make('a2', { userId: userA, ownerEmail: `a-${suffix}@example.test` })
  const campaignB = await make('b', { userId: userB, ownerEmail: `b-${suffix}@example.test`, metadata: { clientOrganizationId: orgs[1]!.id } })
  const house = await make('house')
  const creative = (campaignId: string, storageKey: string) => prisma.creative.create({ data: { campaignId, name: storageKey, type: 'IMAGE', asset: { create: { fileName: storageKey, storageKey, url: `/${storageKey}`, active: true } } } })
  const key = (name: string) => `${name}-${suffix}`
  await creative(campaignA.id, key('of-a'))
  await creative(house.id, key('house'))
  // A house file stays shared after a client campaign has used it.
  await creative(campaignA.id, key('house'))
  const submission = await prisma.creativeSubmission.create({ data: { organizationId: orgs[0]!.id, submitterUserId: userA, submitterEmail: `a-${suffix}@example.test`, fileName: 'x', type: 'IMAGE', storageKey: key('submitted'), url: '/x', checksum: 'a'.repeat(64), mimeType: 'image/png', sizeBytes: BigInt(1), width: 1, height: 1 } })
  const all = [key('of-a'), key('house'), key('submitted')]
  try {
    assert.deepEqual(await foreignAssetKeys(prisma, campaignA.id, all), [])
    assert.deepEqual(await foreignAssetKeys(prisma, campaignA2.id, [key('of-a')]), [])
    assert.deepEqual((await foreignAssetKeys(prisma, campaignB.id, all)).sort(), [key('of-a'), key('submitted')].sort())
    // Nor can a client's file enter a house campaign, from where it would become shared.
    assert.deepEqual(await foreignAssetKeys(prisma, house.id, all), [key('of-a')])
  } finally {
    await prisma.creativeSubmission.delete({ where: { id: submission.id } })
    await prisma.campaign.deleteMany({ where: { id: { in: [campaignA.id, campaignA2.id, campaignB.id, house.id] } } })
    await prisma.organization.deleteMany({ where: { id: { in: orgs.map(item => item.id) } } })
  }
})

test('a sponsored ad is refused where it would never play, and a live campaign keeps a creative', { skip: !enabled }, async () => {
  const suffix = randomUUID().slice(0, 12)
  const window = { startsAt: new Date('2099-01-01T00:00:00Z'), endsAt: new Date('2099-02-01T00:00:00Z') }
  const make = (name: string, data: object = {}) => prisma.campaign.create({ data: { name: `${name} ${suffix}`, status: 'ACTIVE', ...window, ...data } })
  const main = await make('main'), first = await make('first'), second = await make('second'), later = await make('later', { startsAt: new Date('2099-03-01T00:00:00Z'), endsAt: new Date('2099-04-01T00:00:00Z') })
  const creative = (campaignId: string, deliverySlot: 'MAIN' | 'SPONSORED') => prisma.creative.create({ data: { campaignId, name: 'x', type: 'IMAGE', status: 'APPROVED', deliverySlot } })
  const mainCreative = await creative(main.id, 'MAIN')
  for (const item of [first, second, later]) await creative(item.id, 'SPONSORED')
  const screen = (name: string, data: object) => prisma.display.create({ data: { deviceId: `${name}-${suffix}`, name, ...data } })
  const old = await screen('old', {}), modern = await screen('modern', { supportsSponsoredSlot: true, zoneConfig: { create: { layoutContractVersion: 3 } } })
  const assign = (campaignId: string, displayId: string) => prisma.displayCampaignAssignment.create({ data: { campaignId, displayId } })
  try {
    for (const item of [old, modern]) await assign(main.id, item.id)
    await assign(first.id, old.id); await assign(first.id, modern.id)
    const problems = async (campaignId: string) => (await sponsoredPlacementProblems(prisma, campaignId)).map(item => `${item.name}:${item.reason}`).sort()
    assert.deepEqual(await problems(main.id), [])
    assert.deepEqual(await problems(first.id), ['old:SPONSORED_SLOT_UNSUPPORTED'])
    await assign(second.id, modern.id); await assign(later.id, modern.id)
    assert.deepEqual(await problems(second.id), ['modern:SPONSORED_SLOT_BOOKED'])
    assert.deepEqual(await problems(later.id), [])

    assert.equal(await isOnlyCreativeOfLiveCampaign(prisma, mainCreative.id), true)
    await creative(main.id, 'MAIN')
    assert.equal(await isOnlyCreativeOfLiveCampaign(prisma, mainCreative.id), false)
  } finally {
    await prisma.campaign.deleteMany({ where: { id: { in: [main.id, first.id, second.id, later.id] } } })
    await prisma.display.deleteMany({ where: { id: { in: [old.id, modern.id] } } })
  }
})

test('paid-order and agency campaigns keep their files to their own client', { skip: !enabled }, async () => {
  const suffix = randomUUID().slice(0, 12)
  const organization = await prisma.organization.create({ data: { name: `Agency ${suffix}`, type: 'AGENCY', verificationStatus: 'VERIFIED' } })
  const agency = { ownerEmail: `agency-${suffix}@example.test`, userId: randomUUID() }
  const make = (name: string, data: object = {}) => prisma.campaign.create({ data: { name: `${name} ${suffix}`, status: 'DRAFT', ...data } })
  const clients = await Promise.all(['x', 'y'].map(name => prisma.agencyClient.create({ data: { agencyOrganizationId: organization.id, clientName: `${name} ${suffix}` } })))
  const order = await make('order'), otherOrder = await make('other order'), house = await make('house')
  const forX = await make('x', { ...agency, agencyClientId: clients[0]!.id }), alsoX = await make('x2', { ...agency, agencyClientId: clients[0]!.id }), forY = await make('y', { ...agency, agencyClientId: clients[1]!.id })
  for (const item of [order, otherOrder]) await prisma.auditLog.create({ data: { action: 'CAMPAIGN_CREATED_FROM_ORDER', entityType: 'Campaign', entityId: item.id } })
  const key = (name: string) => `${name}-${suffix}`
  for (const [campaignId, storageKey] of [[order.id, key('order')], [forX.id, key('x')]] as const) await prisma.creative.create({ data: { campaignId, name: storageKey, type: 'IMAGE', asset: { create: { fileName: storageKey, storageKey, url: `/${storageKey}`, active: true } } } })
  const refused = async (campaignId: string, name: string) => (await foreignAssetKeys(prisma, campaignId, [key(name)])).length === 1
  try {
    assert.equal(await refused(order.id, 'order'), false)
    for (const item of [otherOrder, house, forX]) assert.equal(await refused(item.id, 'order'), true, item.name)
    assert.equal(await refused(alsoX.id, 'x'), false)
    for (const item of [forY, house, order]) assert.equal(await refused(item.id, 'x'), true, item.name)
  } finally {
    await prisma.campaign.deleteMany({ where: { id: { in: [order, otherOrder, house, forX, alsoX, forY].map(item => item.id) } } })
    await prisma.agencyClient.deleteMany({ where: { id: { in: clients.map(item => item.id) } } })
    await prisma.organization.delete({ where: { id: organization.id } })
  }
})

test('a sponsor authorization or a simultaneous activation also takes the only sponsored slot', { skip: !enabled }, async () => {
  const suffix = randomUUID().slice(0, 12)
  const make = (name: string) => prisma.campaign.create({ data: { name: `${name} ${suffix}`, status: 'ACTIVE' } })
  const sponsor = async (name: string) => { const campaign = await make(name); const creative = await prisma.creative.create({ data: { campaignId: campaign.id, name, type: 'IMAGE', status: 'APPROVED', deliverySlot: 'SPONSORED' } }); return { campaign, creative } }
  const holder = await sponsor('holder'), rival = await sponsor('rival')
  const screen = await prisma.display.create({ data: { deviceId: `lock-${suffix}`, name: 'screen', supportsSponsoredSlot: true, zoneConfig: { create: { layoutContractVersion: 3 } } } })
  try {
    await prisma.displayCampaignAssignment.create({ data: { campaignId: rival.campaign.id, displayId: screen.id } })
    await prisma.displaySponsorSlotAuthorization.create({ data: { displayId: screen.id, campaignId: holder.campaign.id, creativeId: holder.creative.id } })
    assert.deepEqual((await sponsoredPlacementProblems(prisma, rival.campaign.id)).map(item => item.reason), ['SPONSORED_SLOT_BOOKED'])
    await prisma.displaySponsorSlotAuthorization.deleteMany({ where: { displayId: screen.id } })

    await prisma.campaign.updateMany({ where: { id: { in: [holder.campaign.id, rival.campaign.id] } }, data: { status: 'APPROVED' } })
    await prisma.displayCampaignAssignment.create({ data: { campaignId: holder.campaign.id, displayId: screen.id } })
    const activate = (id: string) => prisma.$transaction(async tx => {
      await tx.campaign.update({ where: { id }, data: { status: 'ACTIVE' } })
      await new Promise(resolve => setTimeout(resolve, 200))
      await assertSponsoredPlacement(tx, id)
    })
    const results = await Promise.allSettled([activate(holder.campaign.id), activate(rival.campaign.id)])
    assert.deepEqual(results.map(item => item.status).sort(), ['fulfilled', 'rejected'])
  } finally {
    await prisma.campaign.deleteMany({ where: { id: { in: [holder.campaign.id, rival.campaign.id] } } })
    await prisma.display.delete({ where: { id: screen.id } })
  }
})
