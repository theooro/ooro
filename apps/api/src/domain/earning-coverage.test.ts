import assert from 'node:assert/strict'
import test from 'node:test'
import { earningCoveredMinutes, earningIntervalMetadata, recordedEarningIntervals, uncreditedEarningIntervals } from './earning-coverage.js'

test('another ride can earn only uncovered time; repeated and adjacent intervals do not pay twice', () => {
  const spans = [{ from: 0, to: 180_000 }, { from: 0, to: 60_000 }]
  const prior = [{ from: 60_000, to: 120_000 }, { from: 120_000, to: 150_000 }]
  assert.deepEqual(uncreditedEarningIntervals(spans, prior), [{ from: 0, to: 60_000 }, { from: 150_000, to: 180_000 }])
  assert.equal(earningCoveredMinutes(uncreditedEarningIntervals(spans, prior)), 1)
  assert.deepEqual(uncreditedEarningIntervals(spans, [{ from: -1, to: 180_000 }]), [])
  assert.deepEqual(uncreditedEarningIntervals([{ from: 180_000, to: 240_000 }], prior), [{ from: 180_000, to: 240_000 }])
})

test('recorded coverage round-trips without changing inputs; unknown historical evidence is not empty coverage', () => {
  const spans = [{ from: 0, to: 60_000 }]
  assert.deepEqual(recordedEarningIntervals(earningIntervalMetadata(spans)), spans)
  assert.deepEqual(spans, [{ from: 0, to: 60_000 }])
  for (const old of [null, { minutes: 1 }, { coverageVersion: 1, coveredIntervals: [{ from: 'invalid', to: 'invalid' }] }]) assert.equal(recordedEarningIntervals(old), null)
})
