import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret } from './http.js'

// Keeps packages/shared-types/fixtures/player-manifest.json true to what a screen receives. The player's
// RealManifestContractTest parses that file. Set OORO_WRITE_PLAYER_MANIFEST=true to write it again after a change.
const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /@127\.0\.0\.1:\d+\/ooro_test/.test(process.env.DATABASE_URL ?? '')
const file = new URL('../../../packages/shared-types/fixtures/player-manifest.json', import.meta.url)
test.after(async () => { await app.close(); await prisma.$disconnect() })

/** Field names and types, without the values: ids, times and tracking links differ on every run. */
const shape = (value: unknown): unknown => Array.isArray(value) ? value.map(shape)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([key, entry]) => [key, shape(entry)]))
  : value === null ? 'null' : typeof value

test('the shared player playlist is what the API sends today', { skip: !enabled }, async () => {
  const token = randomUUID(), now = Date.now(), target = 'https://merchant.example/offers/42'
  const display = await prisma.display.create({ data: { deviceId: `manifest-${token}`, name: 'Synthetic playlist screen', state: 'READY', pairingStatus: 'PAIRED', deviceTokenHash: hashSecret(token), appVersion: '0.3.5', supportsSponsoredSlot: true, supportsDeliveryQuota: true } })
  const campaign = await prisma.campaign.create({ data: {
    name: 'Synthetic playlist campaign', status: 'ACTIVE', commercialFundingStatus: 'PAID', startsAt: new Date(now - 60_000), endsAt: new Date(now + 3_600_000), deliverySlot: 'MAIN',
    metadata: { offer: { brandName: 'OORO Test Advertiser', offerTitle: 'WEB PUSH TEST — 20% OFF', ctaUrl: target } },
    creatives: { create: { name: 'main', type: 'IMAGE', status: 'APPROVED', deliverySlot: 'MAIN', durationSeconds: 10, qrEnabled: true, qrTargetUrl: target,
      asset: { create: { fileName: 'main.png', storageKey: `playlist/${token}/main.png`, url: 'https://assets.example.invalid/main.png', checksum: 'a'.repeat(64), mimeType: 'image/png', active: true } } } },
  } })
  await prisma.displayCampaignAssignment.create({ data: { campaignId: campaign.id, displayId: display.id } })
  const response = await app.inject({ url: '/api/device/manifest', headers: { authorization: `Bearer ${token}` } })
  assert.equal(response.statusCode, 200, response.body)
  const manifest = response.json().data
  assert.equal(manifest.items.length, 1)
  assert.equal(manifest.items[0].offer.brandName, 'OORO Test Advertiser', 'the brand typed in the campaign editor reaches the screen')
  if (process.env.OORO_WRITE_PLAYER_MANIFEST === 'true') await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`)
  assert.deepEqual(shape(manifest), shape(JSON.parse(await readFile(file, 'utf8'))))
})
