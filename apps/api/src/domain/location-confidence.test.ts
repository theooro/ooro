import assert from 'node:assert/strict'
import test from 'node:test'
import { crossCheckSources, locationAnomalies, locationConfidence, type Fix } from './location-confidence.js'
import { nearestFix, proofLocation } from './proof-location.js'

const t0 = new Date('2027-01-01T06:00:00Z')
const fix = (seconds: number, latitude = 12.97, accuracyMeters = 10, longitude = 77.59): Fix => ({ latitude, longitude, accuracyMeters, occurredAt: new Date(+t0 + seconds * 1000) })

test('confidence falls with age and accuracy and is never given to a future or empty fix', () => {
  assert.equal(locationConfidence(fix(0), new Date(+t0 + 15_000)), 'HIGH')
  assert.equal(locationConfidence(fix(0), new Date(+t0 + 16_000)), 'MEDIUM')
  assert.equal(locationConfidence(fix(0, 12.97, 150), t0), 'LOW')
  assert.equal(locationConfidence(fix(0), new Date(+t0 + 121_000)), 'NONE')
  assert.equal(locationConfidence(fix(1), t0), 'NONE')
  assert.equal(locationConfidence(fix(0, 0, 5, 0), t0), 'NONE')
  assert.equal(locationConfidence(null, t0), 'NONE')
})

test('one teleported fix is flagged without condemning the honest fixes after it, and nothing is altered', () => {
  const stream = [fix(0), fix(10, 12.9705), fix(20, 13.97), fix(30, 12.9715), fix(40, Number.NaN), fix(50, 0, 5, 0), fix(9_999)]
  const before = structuredClone(stream)
  assert.deepEqual(locationAnomalies(stream, new Date(+t0 + 60_000)), [null, null, 'IMPLAUSIBLE_SPEED', null, 'INVALID', 'NULL_ISLAND', 'FUTURE_TIME'])
  assert.deepEqual(stream, before)
})

test('accuracy explains a jump before it is called an anomaly', () => {
  // About 111 m in one second.
  assert.equal(locationAnomalies([fix(0), fix(1, 12.971)], new Date(+t0 + 5000))[1], 'IMPLAUSIBLE_SPEED')
  assert.equal(locationAnomalies([fix(0, 12.97, 50), fix(1, 12.971, 50)], new Date(+t0 + 5000))[1], null)
})

test('screen and phone are compared, never merged, and silence is not agreement', () => {
  assert.equal(crossCheckSources(fix(0), fix(1, 12.9701), new Date(+t0 + 2000)).agreement, 'AGREE')
  assert.equal(crossCheckSources(fix(0), fix(0, 13.2), new Date(+t0 + 2000)).agreement, 'DISAGREE')
  assert.deepEqual(crossCheckSources(fix(0), null, t0), { agreement: 'UNKNOWN', separationMeters: null })
  assert.equal(crossCheckSources(fix(-600), fix(0), t0).agreement, 'UNKNOWN')
})

test('a play takes the fix nearest in time, not the latest in the window', () => {
  const near = fix(-1), late = fix(110)
  assert.equal(nearestFix([late, near], t0), near)
  assert.equal(nearestFix([fix(-601), fix(121)], t0), null)
})

test('a play is placed inside or outside an area only when its whole uncertainty agrees', () => {
  const area = { latitude: 12.97, longitude: 77.59, radiusMeters: 500 }
  assert.equal(proofLocation(t0, fix(0), area).result, 'INSIDE')
  assert.equal(proofLocation(t0, fix(0, 13.2), area).result, 'OUTSIDE')
  assert.equal(proofLocation(t0, fix(-60), area).result, 'UNCERTAIN', 'a minute-old fix cannot prove 500 m')
  assert.equal(proofLocation(t0, fix(0, 12.9745), area).result, 'UNCERTAIN', 'on the boundary')
  assert.equal(proofLocation(t0, null, area).result, 'NO_LOCATION')
  assert.equal(proofLocation(t0, fix(0)).result, 'LOCATED')
})
