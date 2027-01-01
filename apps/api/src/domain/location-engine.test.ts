import assert from 'node:assert/strict'
import test from 'node:test'
import { filterLocationRoute } from './location-engine.js'
import type { PulsePoint } from './pulse.js'

const baseTime = Date.parse('2027-01-01T00:00:00Z')
const point = (seconds: number, latitude: number, longitude = 77, accuracyM = 3): PulsePoint => ({
  eventId: `event-${seconds}`,
  observedAt: new Date(baseTime + seconds * 1_000),
  clockOffsetMs: 0,
  latitude,
  longitude,
  accuracyM,
  speedMps: null,
  speedAccuracyMps: null,
  bearingDeg: null,
})
const config = { accelerationNoiseMps2: 1.5, innovationGateSigma: 4.5, maxSpeedMps: 55, maxGapSeconds: 35 }

test('constant-velocity Kalman output smooths measurements and never rewrites raw inputs', () => {
  const raw = [point(0, 12), point(1, 12.00009), point(2, 12.00022), point(3, 12.00027)]
  const before = raw.map(value => [value.latitude, value.longitude])
  const filtered = filterLocationRoute(raw, config)
  assert.deepEqual(raw.map(value => [value.latitude, value.longitude]), before)
  assert.equal(filtered.length, raw.length)
  assert.equal(filtered[0]?.disposition, 'BASELINE')
  assert.equal(filtered[1]?.disposition, 'SMOOTHED')
  assert.ok(filtered.slice(1).some(value => (value.correctionMeters ?? 0) > 0))
})

test('large location jump is rejected for route use and the next observation resumes without invented fixes', () => {
  const raw = [point(0, 12), point(1, 12.00005), point(2, 13), point(3, 12.00015)]
  const filtered = filterLocationRoute(raw, config)
  assert.equal(filtered.length, raw.length)
  assert.equal(filtered[2]?.disposition, 'OUTLIER')
  assert.equal(filtered[2]?.latitude, null)
  assert.equal(filtered[3]?.latitude === null, false)
  assert.equal(raw[2]?.latitude, 13)
})

test('long gaps reset the filter and international date-line coordinates stay local', () => {
  const acrossDateLine = [point(0, 10, 179.999), point(20, 10, -179.999)]
  const filtered = filterLocationRoute(acrossDateLine, config)
  assert.equal(filtered[1]?.disposition, 'SMOOTHED')
  assert.ok(Math.abs(Math.abs(filtered[1]!.longitude!) - 180) < 0.01)

  const afterGap = filterLocationRoute([point(0, 10), point(60, 10.001)], config)
  assert.equal(afterGap[1]?.disposition, 'GAP_RESET')
  assert.equal(afterGap[1]?.latitude, 10.001)
})
