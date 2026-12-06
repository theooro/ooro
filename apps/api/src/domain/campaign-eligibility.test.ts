import test from 'node:test'
import assert from 'node:assert/strict'
import { authorizedAllocationWindow, deliveryAssetUrl, deviceManifestPayload, eligibleV3SponsorEditorOptions, manifestValidUntil, MANIFEST_AUTHORIZATION_LEASE_MS, manifestVersionFor, manifestVersionFromDigest, resolveDisplayLayout, selectManifestDeliverySlots, selectV3SponsorSlot, type DisplayManifest } from './campaign-eligibility.js'
import { safeDestination } from './qr-destination.js'

test('manifest versions fit persisted signed INT4 fields', () => {
  const version = manifestVersionFromDigest('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff')
  assert.equal(version, 268435455)
  assert.ok(version > 0 && version <= 2_147_483_647)
})

test('sponsored creative is selected independently and never promoted from a main slot', () => {
  const items = [
    { id: 'main-a', campaignId: 'main', type: 'IMAGE', priority: 3 },
    { id: 'sponsor-video', campaignId: 'sponsor-video', type: 'VIDEO', priority: 99 },
    { id: 'sponsor-image', campaignId: 'sponsor-image', type: 'IMAGE', priority: 2 },
  ]
  const campaigns = [{ id: 'main', deliverySlot: 'MAIN' }, { id: 'sponsor-video', deliverySlot: 'SPONSORED' }, { id: 'sponsor-image', deliverySlot: 'SPONSORED' }]
  const v3 = selectManifestDeliverySlots(items, campaigns, true)
  assert.deepEqual(v3.mainItems.map(item => item.id), ['main-a'])
  assert.equal(v3.sponsoredItem?.id, 'sponsor-image')
  const v2 = selectManifestDeliverySlots(items, campaigns, false)
  assert.deepEqual(v2.mainItems.map(item => item.id), ['main-a'])
  assert.equal(v2.sponsoredItem, null)
})

test('manifest lease is a fixed 15 minutes; creative schedule dates remain separate playback gates', () => {
  const now = new Date('2026-11-04T12:00:00.000Z')
  const until = manifestValidUntil(now)
  assert.equal(MANIFEST_AUTHORIZATION_LEASE_MS, 900_000)
  assert.equal(until.toISOString(), '2026-11-04T12:15:00.000Z')
  const campaignEndsAt = new Date('2026-11-04T12:10:00.000Z')
  assert.ok(until > campaignEndsAt) // The Android selector must still enforce item.endAt.
})

test('scheduled item validity is clipped to campaign and single-day allocation bounds', () => {
  const allocation = new Date('2026-11-05T00:00:00.000Z')
  const window = authorizedAllocationWindow(
    new Date('2026-11-05T08:00:00.000Z'),
    new Date('2026-11-06T12:00:00.000Z'),
    allocation,
    new Date('2026-11-05T09:00:00.000Z'),
    new Date('2026-11-05T20:00:00.000Z'),
  )
  assert.equal(window?.startAt.toISOString(), '2026-11-05T09:00:00.000Z')
  assert.equal(window?.endAt.toISOString(), '2026-11-05T20:00:00.000Z')
  assert.equal(authorizedAllocationWindow(new Date('2026-11-04T00:00:00.000Z'), new Date('2026-11-04T23:00:00.000Z'), allocation, new Date('2026-11-05T00:00:00.000Z'), null), null)
})

test('relative asset URLs become device-fetchable URLs in development', () => {
  const base = process.env.PUBLIC_ASSET_BASE_URL?.replace(/\/$/, '') || 'http://127.0.0.1:3000'
  assert.equal(deliveryAssetUrl('/uploads/creative.png'), `${base}/uploads/creative.png`)
  assert.equal(deliveryAssetUrl('https://cdn.example/creative.png'), 'https://cdn.example/creative.png')
})

test('configured LAN asset base replaces persisted localhost URLs', () => {
  const previous = process.env.PUBLIC_ASSET_BASE_URL
  process.env.PUBLIC_ASSET_BASE_URL = 'http://172.20.10.5:3000'
  assert.equal(deliveryAssetUrl('http://localhost:3000/uploads/creative.png'), 'http://172.20.10.5:3000/uploads/creative.png')
  if (previous === undefined) delete process.env.PUBLIC_ASSET_BASE_URL
  else process.env.PUBLIC_ASSET_BASE_URL = previous
})

test('manifest version changes for creative offer and layout changes but not unchanged content', () => {
  const base = { displayId: 'screen-1', layout: { type: 'AD_NAV_OFFER' }, items: [{ creativeId: 'creative-a', assetId: 'asset-a', offer: { offerTitle: 'Offer A', qrUrl: 'https://theooro.com/go/token-a' } }] }
  assert.equal(manifestVersionFor(base), manifestVersionFor(structuredClone(base)))
  assert.notEqual(manifestVersionFor(base), manifestVersionFor({ ...base, items: [{ ...base.items[0], offer: { offerTitle: 'Offer B', qrUrl: 'https://theooro.com/go/token-b' } }] }))
  assert.notEqual(manifestVersionFor(base), manifestVersionFor({ ...base, layout: { type: 'SPLIT_50_25_25' } }))
  assert.notEqual(manifestVersionFor(base), manifestVersionFor({ ...base, layout: { type: 'AD_NAV_OFFER', contractVersion: 2 } }))
})

test('QR destinations require HTTPS outside local development', () => {
  assert.equal(safeDestination('javascript:alert(1)', false), null)
  assert.equal(safeDestination('http://evil.example/offer', false), null)
  assert.equal(safeDestination('https://example.com/offer', false), 'https://example.com/offer')
})

test('V3 sponsor contract selects only the authorized, approved, eligible, live creative in rendered items', () => {
  const now = new Date('2026-11-12T10:00:00Z')
  const item = { id:'cr-1', campaignId:'ca-1', creativeId:'cr-1', assetId:'as-1', type:'IMAGE', url:'https://cdn.example/a.png', checksum:'a'.repeat(64), durationSeconds:10, priority:1, playsPerLoop:1, startAt:null, endAt:'2026-11-13T00:00:00.000Z', daysOfWeek:[], startTime:null, endTime:null, fitMode:'FIT', qrEnabled:false, qrTargetUrl:null, qrLabel:null, qrVersion:1, offer:{} }
  const candidate = { slotId:'V3_SPONSOR', contractVersion:1, campaignId:'ca-1', creativeId:'cr-1', approved:true, campaignEligible:true, assetId:'as-1', assetActive:true, assetUrl:item.url, checksum:item.checksum, endAt:new Date('2026-11-13T00:00:00Z') }
  assert.deepEqual(selectV3SponsorSlot(candidate, [item], now).creative, { campaignId:'ca-1', creativeId:'cr-1', assetId:'as-1' })
  assert.equal(selectV3SponsorSlot(null, [item], now).creative, null)
  assert.equal(selectV3SponsorSlot({ ...candidate, endAt:now }, [item], now).creative, null)
  assert.equal(selectV3SponsorSlot({ ...candidate, creativeId:'other' }, [item], now).creative, null)
  assert.equal(selectV3SponsorSlot({ ...candidate, approved:false }, [item], now).creative, null)
})

test('V3 sponsor editor offers only approved live candidates that occur in the eligible manifest', () => {
  const item = { id:'cr-1', campaignId:'ca-1', creativeId:'cr-1', assetId:'as-1', type:'IMAGE', url:'https://cdn.example/a.png', checksum:'a'.repeat(64), durationSeconds:10, priority:1, playsPerLoop:1, startAt:null, endAt:null, daysOfWeek:[], startTime:null, endTime:null, fitMode:'FIT', qrEnabled:false, qrTargetUrl:null, qrLabel:null, qrVersion:1, offer:{} }
  const eligible = { campaignId:'ca-1', campaignName:'Approved campaign', creativeId:'cr-1', creativeName:'Approved image', type:'IMAGE', assetId:'as-1', assetUrl:item.url, checksum:item.checksum, approved:true, assetActive:true }
  const candidates = [eligible, { ...eligible, creativeId:'cr-2', assetId:'as-2' }, { ...eligible, creativeId:'cr-3', assetId:'as-3', approved:false }, { ...eligible, creativeId:'cr-4', assetId:'as-4', assetActive:false }, { ...eligible, creativeId:'cr-5', assetId:'as-5', type:'AUDIO' }, { ...eligible, creativeId:'cr-6', assetId:'as-6', assetUrl:'http://cdn.example/a.png' }]
  assert.deepEqual(eligibleV3SponsorEditorOptions([item], candidates), [{ campaignId:'ca-1', campaignName:'Approved campaign', creativeId:'cr-1', creativeName:'Approved image', type:'IMAGE', assetId:'as-1', checksum:item.checksum }])
})

test('unsaved display layout resolves to V3 sponsored with canonical geometry', () => {
  assert.deepEqual(resolveDisplayLayout(null), { layoutVersion: 3, hasSponsorSlot: true, layout: { type: 'FOUR_ZONE', contractVersion: 3, primaryWidthPercent: 80, adHeightPercent: 85, qrHeightPercent: 50, newsScrollSpeed: 42 } })
})

test('explicit persisted custom layout is retained as legacy custom layout', () => {
  assert.deepEqual(resolveDisplayLayout({ layoutType: 'SPLIT_50_25_25', layoutContractVersion: 1, primaryWidthPercent: 62, adHeightPercent: 78, qrHeightPercent: 41, newsScrollSpeed: 60 }), { layoutVersion: 1, hasSponsorSlot: false, layout: { type: 'SPLIT_50_25_25', contractVersion: 1, primaryWidthPercent: 62, adHeightPercent: 78, qrHeightPercent: 41, newsScrollSpeed: 60 } })
  assert.equal(resolveDisplayLayout({ layoutType: 'SPLIT_50_25_25', layoutContractVersion: 3, primaryWidthPercent: 62, adHeightPercent: 78, qrHeightPercent: 41, newsScrollSpeed: 60 }).layoutVersion, 3)
  assert.equal(resolveDisplayLayout({ layoutType: 'UNRECOGNIZED' as never, layoutContractVersion: 1, primaryWidthPercent: 62, adHeightPercent: 78, qrHeightPercent: 41, newsScrollSpeed: 60 }).layoutVersion, 3)
})

test('device manifest response preserves V3 layout and sponsor fields and omits them for legacy custom layout', () => {
  const base = { manifestId:'m', version:1, generatedAt:'2026-11-12T00:00:00Z', expiresAt:'2026-11-12T00:15:00Z', layout:{type:'FOUR_ZONE',primaryWidthPercent:80,adHeightPercent:85,qrHeightPercent:50,newsScrollSpeed:42}, news:{scrollSpeed:42,announcements:[]}, items:[] }
  const v3 = { ...base, layoutVersion:3 as const, sponsorSlot:{ contractVersion:1 as const, slotId:'V3_SPONSOR' as const, creative:null } } satisfies DisplayManifest
  const custom = { ...base, layout:{...base.layout,type:'SPLIT_50_25_25'}, layoutVersion:1 as const } satisfies DisplayManifest
  assert.equal(deviceManifestPayload(v3, 'screen-1').layoutVersion, 3)
  assert.deepEqual(deviceManifestPayload(v3, 'screen-1').sponsorSlot, v3.sponsorSlot)
  assert.equal(deviceManifestPayload(custom, 'screen-1').layoutVersion, 1)
  assert.equal(deviceManifestPayload(custom, 'screen-1').sponsorSlot, undefined)
})
