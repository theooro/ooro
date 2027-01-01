/**
 * Pulse settings and trip aggregation. Pure: no database, no clock.
 *
 * Every number below is a PROVISIONAL engineering default, not an approved threshold. PULSE-05 requires
 * labelled road trials before thresholds are relied on, so event indicators are off unless switched on.
 * Figures are descriptive only: nothing here may affect pay, penalties or eligibility.
 */
import { LOCATION_ENGINE_VERSION, filterLocationRoute } from './location-engine.js'

export const PULSE_ALGORITHM = `pulse-2-${LOCATION_ENGINE_VERSION}`

export const pulseEnabled = (env: NodeJS.ProcessEnv = process.env) => env.OORO_PULSE_ENABLED === 'true'

export function pulseConfig(env: NodeJS.ProcessEnv = process.env) {
  const number = (name: string, fallback: number) => {
    const value = Number(env[`OORO_PULSE_${name}`])
    return Number.isFinite(value) && value > 0 ? value : fallback
  }
  return {
    /** A fix worse than this is stored but not measured from. */
    maxAccuracyMeters: number('MAX_ACCURACY_METERS', 30),
    /** Longer than this between usable fixes is unknown time. No interpolation across it. */
    maxGapSeconds: number('MAX_GAP_SECONDS', 35),
    /** Faster than this between two fixes, or reported, is not believed. */
    maxSpeedMps: number('MAX_SPEED_MPS', 55),
    /** Provisional acceleration noise in the versioned constant-velocity route filter. */
    locationAccelerationNoiseMps2: number('LOCATION_ACCELERATION_NOISE_MPS2', 1.5),
    locationInnovationGateSigma: number('LOCATION_INNOVATION_GATE_SIGMA', 4.5),
    maxSpeedAccuracyMps: number('MAX_SPEED_ACCURACY_MPS', 2),
    stationarySpeedMps: number('STATIONARY_SPEED_MPS', 0.5),
    eventIndicators: env.OORO_PULSE_EVENT_INDICATORS === 'true',
    maxEventIntervalSeconds: number('MAX_EVENT_INTERVAL_SECONDS', 2),
    accelerationMps2: number('ACCELERATION_MPS2', 3),
    brakingMps2: number('BRAKING_MPS2', 3),
    turnDegreesPerSecond: number('TURN_DEGREES_PER_SECOND', 30),
    minTurnSpeedMps: number('MIN_TURN_SPEED_MPS', 5),
    insufficientCoverage: number('INSUFFICIENT_COVERAGE', 0.5),
    okCoverage: number('OK_COVERAGE', 0.8),
    sampleRetentionDays: number('SAMPLE_RETENTION_DAYS', 30),
    summaryRetentionDays: number('SUMMARY_RETENTION_DAYS', 90),
    deleteOnWithdrawal: env.OORO_PULSE_DELETE_ON_WITHDRAWAL !== 'false',
    maxSamplesPerBatch: number('MAX_SAMPLES_PER_BATCH', 200),
    maxSamplesPerSession: number('MAX_SAMPLES_PER_SESSION', 100_000),
    /** Batches per driver per 15 minutes, high enough to drain an offline backlog. */
    batchesPerWindow: number('BATCHES_PER_15_MINUTES', 300),
  }
}
export type PulseConfig = ReturnType<typeof pulseConfig>

export type PulsePoint = {
  eventId: string
  /** The producer's own clock; adding the offset puts it on the server's. */
  observedAt: Date
  clockOffsetMs: number
  latitude: number
  longitude: number
  accuracyM: number
  speedMps: number | null
  speedAccuracyMps: number | null
  bearingDeg: number | null
}
/** Server times. `excluded` is time the driver was on another assignment. */
export type PulseWindow = { start: Date; end: Date | null; excluded: Array<[Date, Date]> }

type Manoeuvre = { end: PulsePoint; change: -1 | 0 | 1; turning: boolean }

const EARTH_METERS = 6_371_008.8
function metersBetween(a: PulsePoint, b: PulsePoint) {
  const rad = Math.PI / 180
  const h = Math.sin((b.latitude - a.latitude) * rad / 2) ** 2
    + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin((b.longitude - a.longitude) * rad / 2) ** 2
  return 2 * EARTH_METERS * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** The smallest speed at or below which this share of the measured time was spent. */
function percentile(segments: Array<{ speed: number; seconds: number }>, share: number) {
  if (!segments.length) return null
  const sorted = [...segments].sort((a, b) => a.speed - b.speed)
  const target = share * sorted.reduce((sum, item) => sum + item.seconds, 0)
  let passed = 0
  for (const item of sorted) if ((passed += item.seconds) >= target - 1e-9) return item.speed
  return sorted.at(-1)!.speed
}

export function aggregatePulse(points: PulsePoint[], window: PulseWindow, config: PulseConfig) {
  const serverMs = (point: PulsePoint) => +point.observedAt + point.clockOffsetMs
  const valid = (point: PulsePoint) => Number.isFinite(serverMs(point)) && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90
    && Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180 && Number.isFinite(point.accuracyM) && point.accuracyM >= 0
  const usable = points.filter(point => valid(point) && point.accuracyM <= config.maxAccuracyMeters
    && serverMs(point) >= +window.start && (!window.end || serverMs(point) <= +window.end))
    // Best fix first among any that claim the same instant, so arrival order never matters.
    .sort((a, b) => serverMs(a) - serverMs(b) || a.accuracyM - b.accuracyM || a.eventId.localeCompare(b.eventId))
    .filter((point, i, all) => !i || serverMs(point) !== serverMs(all[i - 1]!))
  const reported = (point: PulsePoint) => point.speedMps !== null && point.speedAccuracyMps !== null
    && point.speedAccuracyMps >= 0 && point.speedAccuracyMps <= config.maxSpeedAccuracyMps && point.speedMps >= 0 && point.speedMps <= config.maxSpeedMps ? point.speedMps : null

  const flags = new Set<string>()
  if (points.some(point => !valid(point))) flags.add('INVALID_SAMPLES')
  if (points.some(point => point.accuracyM > config.maxAccuracyMeters)) flags.add('LOW_ACCURACY_SAMPLES')
  if (usable.length && usable.every(point => reported(point) === null)) flags.add('NO_REPORTED_SPEED')

  // Retain raw rows unchanged. Only samples outside assignment exclusions feed the
  // route filter, and each excluded window creates a fresh filter segment.
  const segments: PulsePoint[][] = []
  let segment: PulsePoint[] = []
  const flush = () => { if (segment.length) segments.push(segment); segment = [] }
  for (const point of usable) {
    const at = serverMs(point)
    if (window.excluded.some(([from, to]) => at >= +from && at < +to)) { flush(); continue }
    const previous = segment.at(-1)
    if (previous && window.excluded.some(([from, to]) => serverMs(previous) < +to && at > +from)) flush()
    segment.push(point)
  }
  flush()
  const filteredSegments = segments.map(points => filterLocationRoute(points, {
    accelerationNoiseMps2: config.locationAccelerationNoiseMps2,
    innovationGateSigma: config.locationInnovationGateSigma,
    maxSpeedMps: config.maxSpeedMps,
    maxGapSeconds: config.maxGapSeconds,
  }))
  const rejectedFilterPoints = filteredSegments.flat().filter(result => result.disposition === 'OUTLIER')
  if (rejectedFilterPoints.length) {
    flags.add('FILTERED_GPS_OUTLIERS')
  }
  // A rejected observation is a coverage break. Do not join its neighbours and
  // claim distance through a period for which the route has no accepted fix.
  const routeSegments: PulsePoint[][] = []
  for (const results of filteredSegments) {
    let accepted: PulsePoint[] = []
    const flushRoute = () => { if (accepted.length) routeSegments.push(accepted); accepted = [] }
    for (const result of results) {
      if (result.disposition === 'GAP_RESET') flags.add('GAPS')
      if (result.latitude === null || result.longitude === null || result.disposition === 'GAP_RESET') {
        flushRoute()
        if (result.latitude !== null && result.longitude !== null) accepted.push({ ...result.point, latitude: result.latitude, longitude: result.longitude })
        continue
      }
      accepted.push({ ...result.point, latitude: result.latitude, longitude: result.longitude })
    }
    flushRoute()
  }

  let distance = 0, covered = 0, eventSeconds = 0, turnSeconds = 0
  const speeds: Array<{ speed: number; seconds: number }> = []
  const counts = { accelerations: 0, brakings: 0, turns: 0 }
  // What the previous pair was doing, so a manoeuvre lasting several samples counts once.
  let last = null as Manoeuvre | null
  for (let i = 1; i < usable.length; i++) {
    const a = usable[i - 1]!, b = usable[i]!
    const seconds = (serverMs(b) - serverMs(a)) / 1000
    if (seconds > 0 && metersBetween(a, b) / seconds > config.maxSpeedMps) flags.add('IMPLAUSIBLE_JUMPS')
  }
  for (const route of routeSegments) {
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1]!, b = route[i]!
      const seconds = (serverMs(b) - serverMs(a)) / 1000
      if (window.excluded.some(([from, to]) => serverMs(a) < +to && serverMs(b) > +from)) continue
      if (seconds > config.maxGapSeconds) { flags.add('GAPS'); continue }
      let meters = metersBetween(a, b)
      if (meters / seconds > config.maxSpeedMps) { flags.add('IMPLAUSIBLE_JUMPS'); continue }
      const from = reported(a), to = reported(b)
      const known = from !== null && to !== null
      if (known && from < config.stationarySpeedMps && to < config.stationarySpeedMps) meters = 0
      covered += seconds
      distance += meters
      speeds.push({ speed: known ? (from + to) / 2 : meters / seconds, seconds })
      if (!config.eventIndicators || !known || seconds > config.maxEventIntervalSeconds) continue
      eventSeconds += seconds
      const previous: Manoeuvre | null = last?.end === a ? last : null
      const rate = (to - from) / seconds
      const change = rate >= config.accelerationMps2 ? 1 : rate <= -config.brakingMps2 ? -1 : 0
      if (change && previous?.change !== change) counts[change === 1 ? 'accelerations' : 'brakings']++
      let turning = false
      if (a.bearingDeg !== null && b.bearingDeg !== null && Math.min(from, to) >= config.minTurnSpeedMps) {
        turnSeconds += seconds
        turning = Math.abs(((b.bearingDeg - a.bearingDeg + 540) % 360) - 180) / seconds >= config.turnDegreesPerSecond
        if (turning && !previous?.turning) counts.turns++
      }
      last = { end: b, change, turning }
    }
  }

  const windowStart = +window.start
  const windowEnd = window.end ? +window.end : Math.max(windowStart, ...usable.map(serverMs))
  // Merge overlapping exclusion windows so reassignment cannot subtract the same time twice.
  const excluded = window.excluded.map(([from, to]) => [Math.max(+from, windowStart), Math.min(+to, windowEnd)])
    .filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to) && to! > from!)
    .sort((a, b) => a[0]! - b[0]!)
  let elsewhere = 0, through = windowStart
  for (const [from, to] of excluded) { elsewhere += Math.max(0, to! - Math.max(from!, through)); through = Math.max(through, to!) }
  const duration = Math.max(0, (windowEnd - windowStart - elsewhere) / 1000)
  const coverage = duration ? Math.min(1, covered / duration) : 0
  const confidence = !covered || coverage < config.insufficientCoverage ? 'INSUFFICIENT' : coverage < config.okCoverage ? 'LOW' : 'OK'
  const shown = confidence !== 'INSUFFICIENT'
  return {
    windowStart: new Date(windowStart),
    windowEnd: new Date(windowEnd),
    durationSeconds: duration,
    coveredSeconds: covered,
    coverage,
    sampleCount: points.length,
    usableCount: routeSegments.reduce((count, route) => count + route.length, 0),
    distanceMeters: covered ? distance : null,
    medianSpeedMps: percentile(speeds, 0.5),
    p85SpeedMps: percentile(speeds, 0.85),
    accelerations: shown && eventSeconds ? counts.accelerations : null,
    brakings: shown && eventSeconds ? counts.brakings : null,
    turns: shown && turnSeconds ? counts.turns : null,
    eventSeconds,
    confidence,
    flags: [...flags].sort(),
  }
}
