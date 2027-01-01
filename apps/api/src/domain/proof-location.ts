import { distance } from './geo-distance.js'
import { invalidFix, MAX_VEHICLE_SPEED_MPS, type Fix } from './location-confidence.js'

/** Where a play happened, as evidence beside the proof. It never changes proof status, billing or pay. */
export type Area = { latitude: number; longitude: number; radiusMeters: number }
export type ProofLocation = {
  result: 'NO_LOCATION' | 'LOCATED' | 'INSIDE' | 'OUTSIDE' | 'UNCERTAIN'
  /** Seconds between the play starting and the position used. */
  gapSeconds: number | null
  /** The vehicle was within this distance of the recorded position when the play started. */
  uncertaintyMeters: number | null
  distanceMeters: number | null
}

const BEFORE_MS = 10 * 60_000
const AFTER_MS = 2 * 60_000

/** The recorded fix closest in time to the play, not merely the latest one in the window. */
export function nearestFix<T extends { occurredAt: Date }>(fixes: readonly T[], at: Date): T | null {
  let best: T | null = null
  for (const fix of fixes) {
    const offset = +fix.occurredAt - +at
    if (offset < -BEFORE_MS || offset > AFTER_MS) continue
    if (!best || Math.abs(offset) < Math.abs(+best.occurredAt - +at)) best = fix
  }
  return best
}

/**
 * INSIDE and OUTSIDE are claimed only when every place the vehicle could have been at that moment agrees.
 * The position is never interpolated, so an old or imprecise fix ends as UNCERTAIN.
 */
export function proofLocation(playedAt: Date, fix: Fix | null, area?: Area): ProofLocation {
  if (!fix || invalidFix(fix) || !Number.isFinite(+playedAt)) return { result: 'NO_LOCATION', gapSeconds: null, uncertaintyMeters: null, distanceMeters: null }
  const gapSeconds = Math.abs(+fix.occurredAt - +playedAt) / 1000
  const uncertaintyMeters = fix.accuracyMeters + gapSeconds * MAX_VEHICLE_SPEED_MPS
  if (!area) return { result: 'LOCATED', gapSeconds, uncertaintyMeters, distanceMeters: null }
  const distanceMeters = distance(fix, area)
  const result = distanceMeters + uncertaintyMeters <= area.radiusMeters ? 'INSIDE'
    : distanceMeters - uncertaintyMeters > area.radiusMeters ? 'OUTSIDE' : 'UNCERTAIN'
  return { result, gapSeconds, uncertaintyMeters, distanceMeters }
}
