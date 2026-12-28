import test from 'node:test'
import assert from 'node:assert/strict'
import { requiresOfferQrResolution, screenCapabilityProfile } from './screen-capabilities.js'
const now = new Date('2026-12-28T12:00:00Z')
test('screen capability profiles use fresh actual landscape pixels and preserve physical acceptance as unverified', () => {
  for (const [widthPx, heightPx, expected] of [[1280, 720, true], [1920, 1080, true], [1024, 600, false], [720, 1280, false]] as const) {
    const profile = screenCapabilityProfile({ display: { widthPx, heightPx, densityDpi: 160 }, widgets: ['CLOCK'] }, now, now)
    assert.equal(profile.offerQr, expected)
    assert.equal(profile.physicalAcceptance, 'UNVERIFIED')
    assert.deepEqual(profile.widgets, ['CLOCK'])
  }
  assert.equal(screenCapabilityProfile({}, now, now).offerQr, false)
  assert.equal(screenCapabilityProfile({ display: { widthPx: 1280, heightPx: 720 } }, new Date(now.getTime() - 900001), now).offerQr, false)
  assert.equal(requiresOfferQrResolution('FOUR_ZONE_V3'), true)
  assert.equal(requiresOfferQrResolution('FULLSCREEN_AD'), false)
})
