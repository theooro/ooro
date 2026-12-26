import test from 'node:test'
import assert from 'node:assert/strict'
import { ADVERTISER_EDITABLE_STATUSES, advertiserMetadata, canAdvertiserEdit } from './advertiser-campaign-edit.js'

test('an advertiser can edit only before OORO approves delivery', () => {
  for (const status of ['DRAFT', 'READY', 'CREATIVE_REQUIRED', 'REJECTED']) assert.equal(canAdvertiserEdit(status), true, status)
  for (const status of ['APPROVED', 'ACTIVE', 'PAUSED', 'SCHEDULED', 'STOPPED', 'COMPLETED', 'CANCELLED', 'ARCHIVED', 'UNKNOWN']) assert.equal(canAdvertiserEdit(status), false, status)
  assert.equal(ADVERTISER_EDITABLE_STATUSES.length, 4)
})

test('once money is recorded the advertiser cannot change what was paid for', () => {
  for (const funding of ['PAID', 'FUNDED']) assert.equal(canAdvertiserEdit('DRAFT', funding), false, funding)
  for (const funding of ['UNFUNDED', 'PENDING', 'INTERNAL_TEST']) assert.equal(canAdvertiserEdit('DRAFT', funding), true, funding)
})

test('advertiser metadata cannot change what screens show or how a campaign is priced', () => {
  const brief = { city: 'Mysuru', area: 'VV Mohalla', deliveryTier: 'STANDARD', target: { mode: 'CITYWIDE' }, timezone: 'Asia/Kolkata', goal: 'Reach' }
  const injected = { offer: { ctaUrl: 'https://example.test' }, presentationLayout: 'FULLSCREEN_AD', ctaUrl: 'https://example.test', ctaType: 'CALL', headline: 'x', budget: 1, currency: 'USD', total: 1 }
  assert.deepEqual(advertiserMetadata({ ...brief, ...injected }), brief)
  assert.deepEqual(advertiserMetadata(null), {})
  assert.deepEqual(advertiserMetadata(['offer']), {})
})
