import test from 'node:test'
import assert from 'node:assert/strict'
import { canonicalProofId, canonicalProofStatus, proofIdentityBelongsToDisplay } from './proof-policy.js'

test('standalone proof remains canonical without a ride id', () => {
  assert.equal(canonicalProofId('device-proof-1'), 'device-proof-1')
  assert.equal(canonicalProofStatus(true, 10, 10), 'VALID')
})

test('ride-linked and standalone retries use the same stable proof identity', () => {
  assert.equal(canonicalProofId('proof-1', 'event-1'), 'proof-1')
  assert.equal(canonicalProofId(undefined, 'event-1'), 'event-1')
  assert.equal(canonicalProofStatus(false, 10, 10), 'FAILED')
  assert.equal(canonicalProofStatus(true, 5, 10), 'PARTIAL')
})

test('successful proof with offline unverified timing is not marked billable', () => {
  assert.equal(canonicalProofStatus(true, 10, 10, false), 'UNVERIFIED_TIME')
  assert.equal(canonicalProofStatus(false, 10, 10, false), 'FAILED')
})

test('proof retries cannot move a canonical proof between displays', () => {
  assert.equal(proofIdentityBelongsToDisplay(undefined, 'display-a'), true)
  assert.equal(proofIdentityBelongsToDisplay('display-a', 'display-a'), true)
  assert.equal(proofIdentityBelongsToDisplay('display-a', 'display-b'), false)
})

test('power and process loss remain incomplete even when completion flags conflict', async () => {
  const { proofPlaybackCompleted } = await import('./proof-policy.js')
  for (const reason of ['UNKNOWN_POWER_LOSS', 'UNKNOWN_PROCESS_DEATH']) {
    assert.equal(proofPlaybackCompleted(true, true, reason), false)
    assert.equal(canonicalProofStatus(proofPlaybackCompleted(true, true, reason), 10, 10), 'FAILED')
  }
  assert.equal(proofPlaybackCompleted(undefined, true, undefined), true)
})


test('elapsed proof duration bounds reject contradictory clocks while allowing integer rounding', async () => {
  const { proofDurationFitsElapsed, payableProofSeconds } = await import('./proof-policy.js')
  const start = new Date(0)
  assert.equal(proofDurationFitsElapsed(start, new Date(1000), 60), false)
  assert.equal(proofDurationFitsElapsed(start, new Date(-1), 0), false)
  assert.equal(proofDurationFitsElapsed(start, new Date(59_600), 60), true)
  assert.equal(proofDurationFitsElapsed(start, undefined, 60), true)
  assert.equal(payableProofSeconds(start, new Date(1000), 60, 60), 1)
  assert.equal(payableProofSeconds(start, new Date(59_600), 60, 60), 59.6)
  assert.equal(payableProofSeconds(start, null, 60, 60), 0)
  assert.equal(payableProofSeconds(start, new Date(60_000), 60, 30), 30)
  assert.equal(payableProofSeconds(start, new Date(-1), 60, 60), 0)
})
