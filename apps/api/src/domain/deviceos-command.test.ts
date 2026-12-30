import assert from 'node:assert/strict'
import test from 'node:test'
import { deviceOsAckApplies } from './deviceos-command.js'

const at = (status: string, errorCode: string | null = null) => ({ status, errorCode })

test('DeviceOS acknowledgements only move a command forward', () => {
  assert.equal(deviceOsAckApplies(at('DELIVERED'), 'RECEIVED'), true)
  assert.equal(deviceOsAckApplies(at('RECEIVED'), 'PROCESSING'), true)
  assert.equal(deviceOsAckApplies(at('PROCESSING'), 'RECEIVED'), false)
  assert.equal(deviceOsAckApplies(at('PENDING_USER_ACTION'), 'SUCCEEDED'), true)
  assert.equal(deviceOsAckApplies(at('DELIVERED'), 'UNSUPPORTED'), true)
})

test('the first device outcome stands, but replaces a server timeout', () => {
  for (const done of ['SUCCEEDED', 'UNSUPPORTED']) assert.equal(deviceOsAckApplies(at(done), 'FAILED'), false)
  assert.equal(deviceOsAckApplies(at('FAILED', 'APPLICATION_START_DENIED'), 'SUCCEEDED'), false)
  assert.equal(deviceOsAckApplies(at('FAILED', 'EXPIRED_UNACKNOWLEDGED'), 'SUCCEEDED'), true)
})
