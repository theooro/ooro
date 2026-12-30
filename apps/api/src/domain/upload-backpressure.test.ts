import test from 'node:test'
import assert from 'node:assert/strict'
import { retryAfterSeconds, uploadSlots } from './upload-backpressure.js'

test('slots are bounded and returned exactly once', () => {
  const slots = uploadSlots(2)
  const first = slots.take()!, second = slots.take()!
  assert.equal(slots.take(), null)
  first(); first()
  assert.ok(slots.take())
  assert.equal(slots.take(), null)
  second()
  assert.ok(slots.take())
})

test('the retry delay is a whole number of seconds from 1 to 5', () => {
  assert.equal(retryAfterSeconds(0), 1)
  assert.equal(retryAfterSeconds(0.999999), 5)
})
