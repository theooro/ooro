import assert from 'node:assert/strict'
import test from 'node:test'
import { layoutDeviceRequirements, standardLayoutDelivery } from './layout-delivery.js'
import { standardV3Draft } from './layout-studio.js'

const ready = { pairingStatus: 'PAIRED', state: 'READY', tags: ['cap:live-layout-v1'], appVersion: '0.3.5-rc.2', supportsSponsoredSlot: true, supportsDeliveryQuota: true }
const codes = (change: Partial<Record<keyof typeof ready, unknown>>) => layoutDeviceRequirements({ ...ready, ...change } as typeof ready).map(item => item.code)

test('a screen reporting every native V3 requirement has nothing unmet', () => {
  assert.deepEqual(codes({}), [])
  assert.deepEqual(codes({ appVersion: '0.4.0' }), [])
  assert.deepEqual(codes({ appVersion: '1.0.0' }), [])
})

test('each missing requirement is reported separately', () => {
  assert.deepEqual(codes({ pairingStatus: 'UNPAIRED' }), ['NOT_PAIRED'])
  for (const state of ['DISABLED', 'DELETED', 'BLOCKED']) assert.deepEqual(codes({ state }), ['SCREEN_BLOCKED'])
  assert.deepEqual(codes({ appVersion: '0.3.4' }), ['PLAYER_VERSION'])
  assert.deepEqual(codes({ appVersion: null }), ['PLAYER_VERSION'])
  assert.deepEqual(codes({ tags: [] }), ['LIVE_LAYOUT_CAPABILITY'])
  assert.deepEqual(codes({ supportsSponsoredSlot: false }), ['SPONSORED_SLOT'])
  assert.deepEqual(codes({ supportsDeliveryQuota: false }), ['DELIVERY_QUOTA'])
  assert.equal(codes({ tags: [], appVersion: null, pairingStatus: 'PENDING' }).length, 3)
})

test('delivery is limited to the 1280x720 target the native player accepts', () => {
  const assignment = (contract: unknown) => ({ id: 'a', template: { state: 'PUBLISHED' }, revision: { id: 'r', revision: 1, contract } })
  assert.ok(standardLayoutDelivery(assignment(standardV3Draft())))
  assert.equal(standardLayoutDelivery(assignment({ ...standardV3Draft(), target: { width: 1920, height: 1080 } })), null)
})
