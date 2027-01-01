import assert from 'node:assert/strict'
import test from 'node:test'
import { aggregatePulse, pulseConfig, pulseEnabled, type PulsePoint } from './pulse.js'

// These fixtures pin the versioned filter output to millimetre-level tolerances.
const t0 = Date.parse('2026-12-29T10:00:00Z')
const at = (seconds: number) => new Date(t0 + seconds * 1000)
const point = (seconds: number, steps: number, extra: Partial<PulsePoint> = {}): PulsePoint => ({
  eventId: `e${String(seconds).padStart(5, '0')}`, observedAt: at(seconds), clockOffsetMs: 0,
  latitude: 12 + steps * 0.001, longitude: 77, accuracyM: 5, speedMps: null, speedAccuracyMps: null, bearingDeg: null, ...extra,
})
const config = pulseConfig({})
const indicators = pulseConfig({ OORO_PULSE_EVENT_INDICATORS: 'true' })
const window = (end: number | null, excluded: Array<[Date, Date]> = []) => ({ start: at(0), end: end === null ? null : at(end), excluded })
const near = (actual: number | null, expected: number) => assert.ok(actual !== null && Math.abs(actual - expected) < 0.001, `${actual} is not ${expected}`)

test('a steady run: distance, speed from distance over time, full coverage', () => {
  const points = Array.from({ length: 11 }, (_, i) => point(i * 10, i))
  const result = aggregatePulse(points, window(100), config)
  near(result.distanceMeters, 1111.9769974805074)
  near(result.medianSpeedMps, 11.111560638791355)
  near(result.p85SpeedMps, 11.151376074231361)
  assert.equal(result.durationSeconds, 100)
  assert.equal(result.coveredSeconds, 100)
  assert.equal(result.coverage, 1)
  assert.equal(result.confidence, 'OK')
  // Never measured is unknown, not zero.
  assert.deepEqual([result.accelerations, result.brakings, result.turns], [null, null, null])
})

test('a gap stays unknown: no distance across it and coverage says so', () => {
  const points = [point(0, 0), point(10, 1), point(20, 2), point(80, 8), point(90, 9), point(100, 10)]
  const result = aggregatePulse(points, window(100), config)
  near(result.distanceMeters, 445.2748777272842)
  assert.equal(result.coveredSeconds, 40)
  assert.equal(result.coverage, 0.4)
  assert.equal(result.confidence, 'INSUFFICIENT')
  assert.ok(result.flags.includes('GAPS'))
})

test('an impossible jump is rejected on both sides; a poor fix is simply left out', () => {
  const jumped = [point(0, 0), point(10, 1), point(20, 1002), point(30, 3), point(40, 4)]
  const jump = aggregatePulse(jumped, window(40), config)
  near(jump.distanceMeters, 221.78235885299966)
  assert.equal(jump.coveredSeconds, 20)
  assert.ok(jump.flags.includes('IMPLAUSIBLE_JUMPS'))
  assert.ok(jump.flags.includes('FILTERED_GPS_OUTLIERS'))
  const poor = aggregatePulse([point(0, 0), point(10, 1), point(20, 50, { accuracyM: 100 }), point(30, 3), point(40, 4)], window(40), config)
  near(poor.distanceMeters, 444.5512819928357)
  assert.equal(poor.coveredSeconds, 40)
  assert.deepEqual([poor.sampleCount, poor.usableCount], [5, 4])
  assert.ok(poor.flags.includes('LOW_ACCURACY_SAMPLES'))
})

test('reported speed with a usable accuracy is preferred, weighted by time', () => {
  const speed = (v: number) => ({ speedMps: v, speedAccuracyMps: 0.5 })
  const result = aggregatePulse([point(0, 0, speed(10)), point(10, 1, speed(10)), point(20, 2, speed(20)), point(40, 4, speed(20))], window(40), config)
  // Segment speeds 10 (10 s), 15 (10 s), 20 (20 s).
  assert.equal(result.medianSpeedMps, 15)
  assert.equal(result.p85SpeedMps, 20)
})

test('GPS drift while standing is not distance', () => {
  const still = { speedMps: 0.2, speedAccuracyMps: 0.5 }
  const result = aggregatePulse([point(0, 0, still), point(10, 0.1, still), point(20, 0, still)], window(20), config)
  assert.equal(result.distanceMeters, 0)
  assert.equal(result.coveredSeconds, 20)
})

const drive = (accuracy: number | null) => [10, 10, 14, 18, 18, 14, 10, 10].map((v, i) =>
  point(i, i * 0.1, { speedMps: v, speedAccuracyMps: accuracy, bearingDeg: [0, 0, 45, 90, 90, 90, 90, 90][i]! }))

test('event indicators: off by default, and counted as episodes when switched on', () => {
  const off = aggregatePulse(drive(0.5), window(7), config)
  assert.deepEqual([off.accelerations, off.brakings, off.turns, off.eventSeconds], [null, null, null, 0])
  const on = aggregatePulse(drive(0.5), window(7), indicators)
  // +4 m/s2 for two seconds is one acceleration, -4 for two is one braking, 45 deg/s for two is one turn.
  assert.deepEqual([on.accelerations, on.brakings, on.turns, on.eventSeconds], [1, 1, 1, 7])
})

test('indicators are unknown, not zero, without reported speed accuracy or with poor coverage', () => {
  const unqualified = aggregatePulse(drive(null), window(7), indicators)
  assert.deepEqual([unqualified.accelerations, unqualified.brakings, unqualified.turns], [null, null, null])
  assert.ok(unqualified.flags.includes('NO_REPORTED_SPEED'))
  const sparse = aggregatePulse(drive(0.5), window(100), indicators)
  assert.equal(sparse.confidence, 'INSUFFICIENT')
  assert.deepEqual([sparse.accelerations, sparse.brakings, sparse.turns], [null, null, null])
})

test('the result does not depend on arrival order', () => {
  const points = drive(0.5)
  assert.deepEqual(aggregatePulse([...points].reverse(), window(7), indicators), aggregatePulse(points, window(7), indicators))
})

test('no usable data is unknown, never a zero-distance trip', () => {
  const result = aggregatePulse([], window(600), config)
  assert.deepEqual([result.distanceMeters, result.medianSpeedMps, result.coverage, result.confidence], [null, null, 0, 'INSUFFICIENT'])
})

test('time on another assignment is left out, and an open session ends at the last sample', () => {
  const points = [point(0, 0), point(10, 1), point(50, 5), point(60, 6)]
  const result = aggregatePulse(points, window(null, [[at(20), at(40)]]), config)
  assert.equal(result.durationSeconds, 40)
  assert.equal(result.coveredSeconds, 20)
  near(result.distanceMeters, 221.71006823352695)
})

test('disabled unless switched on, and thresholds are configuration', () => {
  assert.equal(pulseEnabled({}), false)
  assert.equal(pulseEnabled({ OORO_PULSE_ENABLED: 'TRUE' }), false)
  assert.equal(pulseEnabled({ OORO_PULSE_ENABLED: 'true' }), true)
  assert.equal(pulseConfig({ OORO_PULSE_MAX_GAP_SECONDS: '60' }).maxGapSeconds, 60)
  // Nonsense falls back to the provisional default rather than switching a check off.
  assert.equal(pulseConfig({ OORO_PULSE_MAX_GAP_SECONDS: '-1' }).maxGapSeconds, 35)
  assert.equal(pulseConfig({ OORO_PULSE_SAMPLE_RETENTION_DAYS: 'abc' }).sampleRetentionDays, 30)
})


test('corrected server time orders fixes, deduplicates instants and bounds coverage to the assignment', () => {
  const points = [point(100, 1, { clockOffsetMs: -90_000 }), point(0, 0), point(20, 2), point(200, 20)]
  const result = aggregatePulse(points, window(20), config)
  near(result.distanceMeters, 222.6374388636421)
  assert.equal(result.coveredSeconds, 20)
  assert.equal(result.usableCount, 3)
  assert.equal(result.coverage, 1)
  const duplicate = aggregatePulse([point(0, 0), point(100, 1, { clockOffsetMs: -100_000, accuracyM: 100 }), point(10, 1)], window(10), config)
  assert.equal(duplicate.coveredSeconds, 10)
})

test('overlapping assignment exclusions subtract their union and invalid fixes stay unknown', () => {
  const result = aggregatePulse([point(0, 0), point(10, 1), point(20, 2), point(50, 5), point(60, 6)], window(60, [[at(20), at(40)], [at(30), at(50)]]), config)
  assert.equal(result.durationSeconds, 30)
  assert.equal(result.coveredSeconds, 20)
  const invalid = aggregatePulse([point(0, 0, { latitude: NaN }), point(10, 1, { accuracyM: -1 })], window(10), config)
  assert.equal(invalid.distanceMeters, null)
  assert.ok(invalid.flags.includes('INVALID_SAMPLES'))
})

test('a rejected route fix breaks coverage instead of joining its neighbours', () => {
  const result = aggregatePulse([point(0, 0), point(10, 1), point(20, 1002), point(30, 3), point(40, 4)], window(40), config)
  assert.equal(result.coveredSeconds, 20)
  assert.equal(result.usableCount, 4)
  assert.ok(result.flags.includes('FILTERED_GPS_OUTLIERS'))
})
