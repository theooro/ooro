import { distance } from './geo-distance.js'

/** Judgements about a position. None of them changes, moves or replaces the observation itself. */
export type Fix = { latitude: number; longitude: number; accuracyMeters: number; occurredAt: Date }
export type Confidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE'
export type Anomaly = 'INVALID' | 'NULL_ISLAND' | 'FUTURE_TIME' | 'IMPLAUSIBLE_SPEED'

/** Faster than any road vehicle OORO carries; provisional until field tested. */
export const MAX_VEHICLE_SPEED_MPS = 45
const HIGH = { ageSeconds: 15, accuracyMeters: 20 }
const MEDIUM = { ageSeconds: 30, accuracyMeters: 50 }
const LOW = { ageSeconds: 120, accuracyMeters: 200 }

export function invalidFix(fix: Fix): Anomaly | null {
  if (![fix.latitude, fix.longitude, fix.accuracyMeters, +fix.occurredAt].every(Number.isFinite)
    || Math.abs(fix.latitude) > 90 || Math.abs(fix.longitude) > 180 || fix.accuracyMeters < 0) return 'INVALID'
  // 0,0 is what a receiver without a fix reports.
  return fix.latitude === 0 && fix.longitude === 0 ? 'NULL_ISLAND' : null
}

/** How far a position can be relied on at a given moment. Unknown is never rounded up. */
export function locationConfidence(fix: Fix | null, at: Date): Confidence {
  if (!fix || invalidFix(fix)) return 'NONE'
  const age = (+at - +fix.occurredAt) / 1000
  if (age < 0) return 'NONE'
  for (const [level, limit] of [['HIGH', HIGH], ['MEDIUM', MEDIUM], ['LOW', LOW]] as const) {
    if (age <= limit.ageSeconds && fix.accuracyMeters <= limit.accuracyMeters) return level
  }
  return 'NONE'
}

/**
 * Flags observations in one stream, by index. A jump counts only when it exceeds what the two accuracies
 * and the fastest possible vehicle explain together. A flagged fix is not used to judge the next one.
 */
export function locationAnomalies(stream: Fix[], now = new Date()): Array<Anomaly | null> {
  const flags: Array<Anomaly | null> = stream.map(fix => invalidFix(fix) ?? (+fix.occurredAt > +now ? 'FUTURE_TIME' : null))
  const order = stream.map((_, index) => index).filter(index => !flags[index]).sort((a, b) => +stream[a]!.occurredAt - +stream[b]!.occurredAt)
  let last: Fix | null = null
  for (const index of order) {
    const fix = stream[index]!
    if (last) {
      const reach = (+fix.occurredAt - +last.occurredAt) / 1000 * MAX_VEHICLE_SPEED_MPS + last.accuracyMeters + fix.accuracyMeters
      if (distance(last, fix) > reach) { flags[index] = 'IMPLAUSIBLE_SPEED'; continue }
    }
    last = fix
  }
  return flags
}

/**
 * Whether the screen's own receiver and the driver's phone describe the same vehicle.
 * The two stay separate sources: agreement raises trust, and neither position is averaged into the other.
 */
export function crossCheckSources(screen: Fix | null, phone: Fix | null, at: Date): { agreement: 'AGREE' | 'DISAGREE' | 'UNKNOWN'; separationMeters: number | null } {
  if (!screen || !phone || locationConfidence(screen, at) === 'NONE' || locationConfidence(phone, at) === 'NONE') return { agreement: 'UNKNOWN', separationMeters: null }
  const separationMeters = distance(screen, phone)
  const gap = Math.abs(+screen.occurredAt - +phone.occurredAt) / 1000
  const explained = screen.accuracyMeters + phone.accuracyMeters + gap * MAX_VEHICLE_SPEED_MPS
  return { agreement: separationMeters <= explained ? 'AGREE' : 'DISAGREE', separationMeters }
}
