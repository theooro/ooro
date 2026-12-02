import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { buildDisplayManifest } from './domain/campaign-eligibility.js'
import { THREE_ZONE_AD_SPONSOR_QR_CONTRACT_V1, THREE_ZONE_AD_SPONSOR_QR_V1 } from './domain/presentation-layout.js'

// Only opt in against the repository's disposable local audit database.
const enabled = process.env.OORO_INTEGRATION_TESTS === 'true'
  && /127\.0\.0\.1:55432\/ooro_audit(?:\?|$)/.test(process.env.DATABASE_URL ?? '')

test('three-zone scheduler manifest keeps Main and Sponsored separate and emits only a canonical eligible QR', { skip: !enabled }, async () => {
  const suffix = randomUUID()
  const now = new Date()
  const screen = await prisma.display.create({ data: {
    deviceId: `three-zone-${suffix}`,
    deviceTokenHash: createHash('sha256').update(suffix).digest('hex'),
    name: 'Three-zone manifest integration screen',
    state: 'READY',
    appVersion: '0.3.4-staging.layouts',
    supportsSponsoredSlot: true,
    supportsDeliveryQuota: true,
  } })
  const campaign = await prisma.campaign.create({ data: {
    name: `Three-zone manifest ${suffix}`,
    status: 'ACTIVE',
    commercialFundingStatus: 'PAID',
    startsAt: new Date(now.getTime() - 60_000),
    endsAt: new Date(now.getTime() + 60_000),
    deliverySlot: 'MAIN',
    metadata: {
      presentationLayout: THREE_ZONE_AD_SPONSOR_QR_V1,
      offer: { brandName: 'Fixture Brand', offerTitle: 'Fixture offer', ctaUrl: 'https://merchant.example/offers/42' },
    },
    creatives: { create: [
      {
        name: 'approved main', type: 'IMAGE', status: 'APPROVED', deliverySlot: 'MAIN', durationSeconds: 10,
        qrEnabled: true, qrTargetUrl: 'https://merchant.example/offers/42',
        asset: { create: { fileName: 'main.png', storageKey: `three-zone/${suffix}/main.png`, url: 'https://assets.example.invalid/main.png', checksum: 'a'.repeat(64), mimeType: 'image/png', active: true } },
      },
      {
        name: 'approved sponsor', type: 'IMAGE', status: 'APPROVED', deliverySlot: 'SPONSORED', durationSeconds: 10,
        asset: { create: { fileName: 'sponsor.png', storageKey: `three-zone/${suffix}/sponsor.png`, url: 'https://assets.example.invalid/sponsor.png', checksum: 'b'.repeat(64), mimeType: 'image/png', active: true } },
      },
    ] },
  }, include: { creatives: true } })

  try {
    await prisma.displayCampaignAssignment.create({ data: {
      campaignId: campaign.id,
      displayId: screen.id,
      active: true,
      unlimitedOfflineAuthorized: true,
    } })

    const { manifest } = await buildDisplayManifest(screen.id, now)
    const main = campaign.creatives.find(creative => creative.deliverySlot === 'MAIN')
    const sponsor = campaign.creatives.find(creative => creative.deliverySlot === 'SPONSORED')
    assert.deepEqual(manifest.layout, { ...THREE_ZONE_AD_SPONSOR_QR_CONTRACT_V1, contractVersion: 3, newsScrollSpeed: 42 })
    assert.equal(manifest.items.length, 1)
    assert.equal(manifest.items[0]?.id, main?.id)
    assert.equal(manifest.items[0]?.deliverySlot, 'MAIN')
    assert.equal(manifest.items[0]?.qrEnabled, true)
    assert.match(manifest.items[0]?.qrTargetUrl ?? '', /^https:\/\/theooro\.com\/go\/[A-Za-z0-9_-]{32}$/)
    assert.doesNotMatch(manifest.items[0]?.qrTargetUrl ?? '', /api-staging|staging\.theooro/)
    assert.equal(manifest.sponsoredItem?.id, sponsor?.id)
    assert.equal(manifest.sponsoredItem?.deliverySlot, 'SPONSORED')
    assert.equal(manifest.news.announcements.length, 0)
    assert.equal(typeof manifest.layout, 'object')
    if (typeof manifest.layout === 'object') {
      assert.equal('map' in manifest.layout, false)
      assert.equal('navigation' in manifest.layout, false)
    }

    // The Scheduler-to-manifest QR is a tracked link to the merchant destination,
    // while the player only receives OORO's canonical public tracking URL.
    const trackingLink = await prisma.campaignTrackingLink.findFirst({ where: { campaignId: campaign.id, creativeId: main!.id, displayId: screen.id, active: true } })
    assert.equal(trackingLink?.destinationUrl, 'https://merchant.example/offers/42')
    assert.match(trackingLink?.token ?? '', /^[A-Za-z0-9_-]{32}$/)
  } finally {
    await prisma.campaign.deleteMany({ where: { id: campaign.id } })
    await prisma.display.deleteMany({ where: { id: screen.id } })
  }
})
