import type { PulsePoint } from './pulse.js'

/** Version the transform independently from its producer and raw stored coordinates. */
export const LOCATION_ENGINE_VERSION = 'location-engine-kalman-1'

export type FilteredLocation = {
  point: PulsePoint
  latitude: number | null
  longitude: number | null
  disposition: 'BASELINE' | 'SMOOTHED' | 'GAP_RESET' | 'OUTLIER'
  correctionMeters: number | null
}

export type LocationFilterConfig = {
  accelerationNoiseMps2: number
  innovationGateSigma: number
  maxSpeedMps: number
  maxGapSeconds: number
}

type Vector = { x: number; y: number; z: number }
type AxisCovariance = { position: number; cross: number; velocity: number }
const EARTH_METERS = 6_371_008.8

function toVector(latitude: number, longitude: number): Vector {
  const lat = latitude * Math.PI / 180
  const lon = longitude * Math.PI / 180
  return { x: EARTH_METERS * Math.cos(lat) * Math.cos(lon), y: EARTH_METERS * Math.cos(lat) * Math.sin(lon), z: EARTH_METERS * Math.sin(lat) }
}

function fromVector(vector: Vector) {
  const radius = Math.hypot(vector.x, vector.y, vector.z)
  if (!Number.isFinite(radius) || radius < 1) return null
  return {
    latitude: Math.asin(Math.max(-1, Math.min(1, vector.z / radius))) * 180 / Math.PI,
    longitude: Math.atan2(vector.y, vector.x) * 180 / Math.PI,
  }
}

function distance(a: Vector, b: Vector) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

/**
 * Process actual observations only. No coordinate is emitted for an outlier or between fixes.
 * The input objects and their coordinates are never mutated; callers retain them as raw evidence.
 * This is a constant-velocity Kalman filter in ECEF metres with an uncertainty and speed gate.
 */
export function filterLocationRoute(points: PulsePoint[], config: LocationFilterConfig): FilteredLocation[] {
  const ordered = [...points].sort((a, b) => (+a.observedAt + a.clockOffsetMs) - (+b.observedAt + b.clockOffsetMs) || a.eventId.localeCompare(b.eventId))
  const output: FilteredLocation[] = []
  let position: Vector | null = null
  let velocity: Vector = { x: 0, y: 0, z: 0 }
  let covariance: AxisCovariance[] = []
  let previousAt = 0
  const reset = (point: PulsePoint, measured: Vector, at: number, variance: number, disposition: 'BASELINE' | 'GAP_RESET') => {
    position = measured
    velocity = { x: 0, y: 0, z: 0 }
    covariance = Array.from({ length: 3 }, () => ({ position: variance, cross: 0, velocity: 25 }))
    previousAt = at
    output.push({ point, latitude: point.latitude, longitude: point.longitude, disposition, correctionMeters: 0 })
  }
  for (const point of ordered) {
    const at = +point.observedAt + point.clockOffsetMs
    const valid = Number.isFinite(at) && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90
      && Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180
      && Number.isFinite(point.accuracyM) && point.accuracyM >= 0
    if (!valid) {
      output.push({ point, latitude: null, longitude: null, disposition: 'OUTLIER', correctionMeters: null })
      continue
    }
    const measured = toVector(point.latitude, point.longitude)
    const measurementVariance = Math.max(1, point.accuracyM) ** 2
    if (!position) {
      reset(point, measured, at, measurementVariance, 'BASELINE')
      continue
    }

    const elapsedSeconds = (at - previousAt) / 1000
    if (!(elapsedSeconds > 0)) {
      output.push({ point, latitude: null, longitude: null, disposition: 'OUTLIER', correctionMeters: null })
      continue
    }
    if (elapsedSeconds > config.maxGapSeconds) {
      reset(point, measured, at, measurementVariance, 'GAP_RESET')
      continue
    }

    const dt = elapsedSeconds
    const accelerationVariance = config.accelerationNoiseMps2 ** 2
    const predicted: Vector = {
      x: position.x + velocity.x * dt,
      y: position.y + velocity.y * dt,
      z: position.z + velocity.z * dt,
    }
    const predictedVelocity = { ...velocity }
    const predictedCovariance = covariance.map(axis => ({
      position: axis.position + 2 * dt * axis.cross + dt * dt * axis.velocity + accelerationVariance * dt ** 4 / 4,
      cross: axis.cross + dt * axis.velocity + accelerationVariance * dt ** 3 / 2,
      velocity: axis.velocity + accelerationVariance * dt * dt,
    }))
    const innovationMeters = distance(predicted, measured)
    const uncertaintyMeters = Math.sqrt(predictedCovariance.reduce((sum, axis) => sum + axis.position + measurementVariance, 0))
    const gateMeters = config.innovationGateSigma * uncertaintyMeters + config.maxSpeedMps * dt
    if (innovationMeters > gateMeters) {
      // A rejected fix must not advance the filter clock or state. The next
      // candidate is evaluated from the last accepted observation, so a bad
      // point cannot drag the route or split one interval into two claims.
      output.push({ point, latitude: null, longitude: null, disposition: 'OUTLIER', correctionMeters: null })
      continue
    }

    previousAt = at
    position = predicted
    velocity = predictedVelocity
    covariance = predictedCovariance

    const coordinates = ['x', 'y', 'z'] as const
    const corrected = { ...predicted }
    for (let axisIndex = 0; axisIndex < coordinates.length; axisIndex += 1) {
      const axis = coordinates[axisIndex]!
      const measurement = measured[axis]
      const prior = predictedCovariance[axisIndex]!
      const innovationVariance = prior.position + measurementVariance
      const positionGain = prior.position / innovationVariance
      const velocityGain = prior.cross / innovationVariance
      corrected[axis] = predicted[axis] + positionGain * (measurement - predicted[axis])
      velocity[axis] += velocityGain * (measurement - predicted[axis])
      covariance[axisIndex] = {
        position: Math.max(0, (1 - positionGain) * prior.position),
        cross: (1 - positionGain) * prior.cross,
        velocity: Math.max(0, prior.velocity - velocityGain * prior.cross),
      }
    }
    const coordinate = fromVector(corrected)
    if (!coordinate) {
      output.push({ point, latitude: null, longitude: null, disposition: 'OUTLIER', correctionMeters: null })
      continue
    }
    position = corrected
    output.push({
      point,
      latitude: coordinate.latitude,
      longitude: coordinate.longitude,
      disposition: 'SMOOTHED',
      correctionMeters: distance(measured, corrected),
    })
  }
  return output
}
