import assert from 'node:assert/strict'
import test from 'node:test'
import { aggregatePulse, pulseConfig, type PulsePoint } from './pulse.js'

const epoch = Date.parse('2026-12-29T00:00:00Z')
const at = (s: number) => new Date(epoch + s * 1000)
const fix = (s: number, offset = 0): PulsePoint => ({
  eventId: `independent-${s}`, observedAt: at(s), clockOffsetMs: offset,
  latitude: 12, longitude: 77, accuracyM: 3,
  speedMps: 0, speedAccuracyMps: 0.2, bearingDeg: null,
})

test('independent: repeated exclusion windows must not increase confidence', () => {
  const fixes = [fix(0), fix(10), fix(20), fix(30)]
  const single = aggregatePulse(fixes, { start: at(0), end: at(100), excluded: [[at(40), at(70)]] }, pulseConfig({}))
  const repeated = aggregatePulse(fixes, { start: at(0), end: at(100), excluded: [[at(40), at(70)], [at(40), at(70)]] }, pulseConfig({}))
  assert.equal(single.durationSeconds, 70)
  assert.equal(repeated.durationSeconds, 70)
  assert.equal(repeated.confidence, single.confidence)
})

test('independent: producer clock correction preserves real elapsed time', () => {
  // Producer clock jumps forward 20 s, while the corrected server timeline advances 10 s.
  const summary = aggregatePulse([fix(0), fix(30, -20_000)], { start: at(0), end: at(10), excluded: [] }, pulseConfig({}))
  assert.equal(summary.coveredSeconds, 10)
  assert.ok(summary.coveredSeconds <= summary.durationSeconds)
})

test('independent: measured coverage belongs to the requested window', () => {
  const summary = aggregatePulse([fix(-20), fix(-10), fix(0), fix(10)], { start: at(0), end: at(10), excluded: [] }, pulseConfig({}))
  assert.equal(summary.coveredSeconds, 10)
})
