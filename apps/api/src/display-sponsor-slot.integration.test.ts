import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'
import { buildDisplayManifest } from './domain/campaign-eligibility.js'

const enabled = process.env.OORO_DISPLAY_SPONSOR_INTEGRATION_TESTS === 'true'
  && /@127\.0\.0\.1:\d+\/ooro_test(?:\?|$)/.test(process.env.DATABASE_URL ?? '')

test('explicit sponsor placement stays eligible on repeated saves and cannot bypass creative approval', { skip: !enabled }, async () => {
  const suffix = randomUUID()
  const admin = await prisma.user.create({ data: { phone: `sponsor-admin-${suffix}`, role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const { accessToken } = await issueTokens(admin.id, admin.role, undefined, { mfaVerifiedAt: new Date() })
  const headers = { authorization: `Bearer ${accessToken}` }
  const screen = await prisma.display.create({ data: { deviceId: `sponsor-screen-${suffix}`, name: 'Sponsor integration fixture', deviceTokenHash: hashSecret(suffix), state: 'READY', appVersion: '0.3.4-staging.layouts', supportsDeliveryQuota: true, supportsSponsoredSlot: true, zoneConfig: { create: { layoutType: 'V3_SPONSORED', layoutContractVersion: 3 } } } })
  const campaign = await prisma.campaign.create({ data: { name: `Sponsor fixture ${suffix}`, status: 'ACTIVE', commercialFundingStatus: 'PAID', startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 3600_000), creatives: { create: { name: 'Approved image', type: 'IMAGE', status: 'APPROVED', durationSeconds: 10, asset: { create: { fileName: 'sponsor.png', storageKey: `sponsor-test/${suffix}`, url: 'https://assets.example.invalid/sponsor.png', checksum: 'a'.repeat(64), mimeType: 'image/png', active: true } } } } }, include: { creatives: true } })
  const creative = campaign.creatives[0]!
  try {
    await prisma.displayCampaignAssignment.create({ data: { campaignId: campaign.id, displayId: screen.id, active: true, unlimitedOfflineAuthorized: true } })
    const url = `/api/admin/displays/${screen.id}/sponsor-slot`
    const payload = { campaignId: campaign.id, creativeId: creative.id }
    const anonymous = await app.inject({ method: 'PUT', url, payload })
    assert.equal(anonymous.statusCode, 401, anonymous.body)
    for (let attempt = 0; attempt < 2; attempt++) {
      const saved = await app.inject({ method: 'PUT', url, headers, payload })
      assert.equal(saved.statusCode, 200, saved.body)
      const options = await app.inject({ method: 'GET', url, headers })
      assert.equal(options.statusCode, 200, options.body)
      assert.equal(options.json().data.eligibleCreatives.some((item: { creativeId: string }) => item.creativeId === creative.id), true)
    }
    const delivered = await buildDisplayManifest(screen.id)
    assert.equal(delivered.manifest.sponsoredItem?.creativeId, creative.id)
    assert.equal(delivered.manifest.items.some(item => item.creativeId === creative.id), false)
    // A withdrawn explicit slot must also suppress legacy scheduled sponsor fallback.
    await prisma.creative.update({ where: { id: creative.id }, data: { deliverySlot: 'SPONSORED' } })
    const revoked = await app.inject({ method: 'PUT', url, headers, payload: { campaignId: null, creativeId: null } })
    assert.equal(revoked.statusCode, 200, revoked.body)
    const withdrawn = await buildDisplayManifest(screen.id)
    assert.equal(withdrawn.manifest.sponsoredItem, null)
    assert.equal(withdrawn.manifest.sponsorSlot?.creative, null)
    assert.notEqual(withdrawn.manifest.version, delivered.manifest.version)
    assert.ok(await prisma.displayCommand.findFirst({ where: { displayId: screen.id, commandType: 'SYNC_MANIFEST', payload: { path: ['reason'], equals: 'SPONSOR_WITHDRAWN' } } }))
    const restored = await app.inject({ method: 'PUT', url, headers, payload })
    assert.equal(restored.statusCode, 200, restored.body)
    assert.equal((await buildDisplayManifest(screen.id)).manifest.sponsoredItem?.creativeId, creative.id)
    await prisma.creative.update({ where: { id: creative.id }, data: { status: 'REJECTED' } })
    const invalid = await app.inject({ method: 'PUT', url, headers, payload })
    assert.equal(invalid.statusCode, 422, invalid.body)
    const withheld = await buildDisplayManifest(screen.id)
    assert.equal(withheld.manifest.sponsorSlot?.creative, null)
    assert.equal(withheld.manifest.sponsoredItem, null)
  } finally {
    await prisma.campaign.deleteMany({ where: { id: campaign.id } })
    await prisma.display.deleteMany({ where: { id: screen.id } })
    await prisma.user.deleteMany({ where: { id: admin.id } })
  }
})
