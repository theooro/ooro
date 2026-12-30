import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from './prisma.js'
import { ApiError } from './errors.js'
import { keepPointsSince, lockDriver, missingConsents, phoneClockBeyondCorrection, PHONE_CLOCK_LIMIT_MS } from './domain/driver-consent.js'
import { takeToken } from './domain/rate-limit.js'
import { pulseConfig, pulseEnabled } from './domain/pulse.js'
import { pulseConsent, PULSE_CONSENT_VERSION } from './domain/pulse-consent.js'
import { assignmentWindow } from './domain/pulse-store.js'

/** Allowance at each end of an assignment for what clock correction cannot remove. */
const SLACK_MS = 5_000
/** How far ahead of the server a corrected time may be. */
const FUTURE_MS = 60_000

export type PulsePrincipal = {
  driverId: string
  userId: string
  /** Set only by a device-authenticated caller, never copied from the body. */
  displayId?: string
  via?: 'DIRECT' | 'RELAY'
  /** The producer's clock at the moment of sending, when the transport knows it. */
  deviceTime?: unknown
}
export type PulseResult = { eventId: string | null; status: 'STORED' | 'DUPLICATE' | 'REJECTED' | 'RETRY'; reason?: string }
export type PulseReceipt = {
  receiptId: string
  batchId: string
  sessionId: string
  receivedAt: string
  counts: { stored: number; duplicate: number; rejected: number; retry: number }
  results: PulseResult[]
}

export function assertPulseEnabled() {
  if (!pulseEnabled()) throw new ApiError('PULSE_DISABLED', 'Pulse is not available', 404)
}

const envelope = z.object({
  schemaVersion: z.literal(1),
  batchId: z.uuid(),
  producer: z.object({ id: z.string().min(8).max(160), type: z.enum(['DRIVER_PHONE', 'SCREEN_NATIVE']) }).strict(),
  consentVersion: z.number().int(),
  dutySessionId: z.uuid(),
  shiftId: z.uuid().nullable(),
  rideId: z.uuid().nullish(),
  samples: z.array(z.unknown()).min(1),
}).strict()

const location = z.object({
  eventId: z.uuid(),
  sequence: z.number().int().min(0).max(2_147_483_647),
  signal: z.literal('LOCATION'),
  observedAt: z.iso.datetime({ offset: true }),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyM: z.number().min(0).max(10_000),
  speedMps: z.number().min(0).max(200).nullish(),
  speedAccuracyMps: z.number().min(0).max(200).nullish(),
  bearingDeg: z.number().min(0).max(360).nullish(),
  qualityFlags: z.array(z.string().max(40)).max(8).default([]),
}).strict()

/** JSON with sorted keys, so that the same payload always hashes the same whoever re-encodes it. */
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`
  : JSON.stringify(value) ?? 'null'

const notAssigned = () => new ApiError('NOT_ASSIGNED', 'This assignment is not yours', 403)

/**
 * Store one batch for the signed-in driver, whether it came straight from the app or through a relay.
 * The caller has authenticated the driver; assignment, consent and every record are checked here. The
 * receipt is returned only after the transaction has committed, so it means durably stored.
 */
export async function ingestPulseBatch(principal: PulsePrincipal, batch: unknown): Promise<PulseReceipt> {
  assertPulseEnabled()
  const config = pulseConfig()
  const input = envelope.parse(batch)
  if (input.samples.length > config.maxSamplesPerBatch) throw new ApiError('BATCH_TOO_LARGE', `A batch holds at most ${config.maxSamplesPerBatch} samples`, 422)
  const { driverId } = principal
  const source = input.producer.type === 'SCREEN_NATIVE' ? 'SCREEN' : 'PHONE'
  if ((source === 'SCREEN') !== Boolean(principal.displayId)) throw notAssigned()
  if (!await prisma.driver.findFirst({ where: { id: driverId, userId: principal.userId, user: { accountStatus: 'ACTIVE' } }, select: { id: true } })) throw notAssigned()
  if (!await takeToken(prisma, `pulse:ingest:${driverId}`, { limit: config.batchesPerWindow, windowSeconds: 900, blockSeconds: 60 })) throw new ApiError('PULSE_RATE_LIMITED', 'Too many uploads. Try again shortly.', 429)
  const payloadHash = createHash('sha256').update(canonical(batch)).digest('hex')

  return prisma.$transaction(async tx => {
    // Serialises with consent withdrawal and with the same batch arriving twice at once.
    await lockDriver(tx, driverId)
    // Checked before anything is replayed: after withdrawal there is nothing to acknowledge.
    if ((await missingConsents(tx, driverId)).length) throw new ApiError('CONSENT_REQUIRED', 'Consent is required to record location', 403)
    const consent = await pulseConsent(tx, driverId, config)
    if (consent.state !== 'GRANTED' || input.consentVersion !== PULSE_CONSENT_VERSION) throw new ApiError('PULSE_CONSENT_REQUIRED', 'Pulse consent is required', 403)
    const producer = source === 'PHONE'
      ? await tx.driverDevice.findFirst({ where: { driverId, installationId: input.producer.id, revokedAt: null }, select: { id: true } })
      : await tx.display.findFirst({ where: { id: principal.displayId, deviceId: input.producer.id, pairingStatus: 'PAIRED', deviceTokenHash: { not: null } }, select: { id: true } })
    const duty = await tx.dutySession.findFirst({ where: { id: input.dutySessionId, driverId } })
    if (!producer || !duty || (source === 'PHONE' ? duty.driverDeviceId !== producer.id : duty.displayId !== principal.displayId || duty.status !== 'ACTIVE')) throw notAssigned()
    const prior = await tx.pulseBatch.findUnique({ where: { driverId_batchId: { driverId, batchId: input.batchId } } })
    if (prior && prior.payloadHash !== payloadHash) throw new ApiError('BATCH_CONFLICT', 'This batch id was used for different data', 409)
    if (prior?.complete) return prior.results as unknown as PulseReceipt

    const shift = input.shiftId ? await tx.driverShift.findFirst({ where: { id: input.shiftId, driverId } }) : null
    if (source === 'SCREEN' && (!shift || shift.endedAt || shift.displayId !== principal.displayId || shift.vehicleId !== duty.vehicleId)) throw notAssigned()
    if (source === 'SCREEN' && !await tx.driverAccess.findFirst({ where: { id: shift!.accessId, driverId, displayId: principal.displayId, vehicleId: shift!.vehicleId, revokedAt: null }, select: { id: true } })) throw notAssigned()
    if (input.shiftId && (!shift || (shift.endedAt && shift.endedAt <= duty.startedAt) || (duty.endedAt && shift.startedAt >= duty.endedAt))) throw notAssigned()
    if (input.rideId && !await tx.ride.findFirst({ where: { id: input.rideId, driverId }, select: { id: true } })) throw notAssigned()
    const window = await assignmentWindow(tx, duty, shift)
    const assignmentKey = source === 'SCREEN' ? `${shift!.id}:SCREEN:${principal.displayId}` : shift?.id ?? 'duty'
    const session = await tx.pulseSession.upsert({
      where: { dutySessionId_assignmentKey: { dutySessionId: duty.id, assignmentKey } },
      update: {},
      create: { source, driverId, dutySessionId: duty.id, shiftId: shift?.id, assignmentKey, vehicleId: shift?.vehicleId ?? duty.vehicleId, displayId: shift?.displayId ?? duty.displayId, organizationId: shift?.organizationId, startedAt: window.start },
    })

    const now = Date.now()
    // How far the server is ahead of the phone, within what is safe to correct.
    const phone = Number(principal.deviceTime)
    const offset = Number.isFinite(phone) && phone > 0 ? Math.round(Math.max(-PHONE_CLOCK_LIMIT_MS, Math.min(PHONE_CLOCK_LIMIT_MS, now - phone))) : 0
    const unreliable = phoneClockBeyondCorrection(principal.deviceTime, now)
    const consentedSince = Math.max(+await keepPointsSince(tx, driverId), +consent.latest!.createdAt)
    const oldest = now - config.sampleRetentionDays * 86_400_000

    const parsed = input.samples.map(raw => {
      const record = raw as { eventId?: unknown; signal?: unknown } | null
      const result = location.safeParse(raw)
      return { data: result.success ? result.data : null, eventId: typeof record?.eventId === 'string' ? record.eventId.slice(0, 64) : null, otherSignal: !result.success && typeof record?.signal === 'string' && record.signal !== 'LOCATION' }
    })
    const ids = parsed.flatMap(item => item.data ? [item.data.eventId] : [])
    const existing = new Map((await tx.pulseSample.findMany({ where: { driverId, eventId: { in: ids } } })).map(row => [row.eventId, row]))
    let held = await tx.pulseSample.count({ where: { sessionId: session.id } })
    const rows: Prisma.PulseSampleCreateManyInput[] = []
    const pending = new Map<string, Prisma.PulseSampleCreateManyInput>()

    const judge = (item: typeof parsed[number]): PulseResult => {
      const { eventId } = item
      const rejected = (reason: string): PulseResult => ({ eventId, status: 'REJECTED', reason })
      // With a clock too far out to correct, leave a time-based refusal open so the phone sends it again.
      const timing = (reason: string): PulseResult => unreliable ? { eventId, status: 'RETRY', reason: 'CLOCK_SKEW' } : rejected(reason)
      const value = item.data
      if (!value) return rejected(item.otherSignal ? 'UNSUPPORTED_SIGNAL' : 'INVALID')
      const observedAt = new Date(value.observedAt)
      const before = pending.get(value.eventId) ?? existing.get(value.eventId)
      if (before) {
        const same = +new Date(before.observedAt) === +observedAt && before.latitude === value.latitude && before.longitude === value.longitude && before.accuracyM === value.accuracyM && before.sessionId === session.id
          && before.source === source && before.sequence === value.sequence
          && (before.speedMps ?? null) === (value.speedMps ?? null) && (before.speedAccuracyMps ?? null) === (value.speedAccuracyMps ?? null)
          && (before.bearingDeg ?? null) === (value.bearingDeg ?? null) && canonical(before.qualityFlags) === canonical(value.qualityFlags)
        return same ? { eventId, status: 'DUPLICATE' } : rejected('CONFLICT')
      }
      const at = +observedAt + offset
      if (at > now + FUTURE_MS) return timing('FUTURE')
      if (at < oldest || session.samplesPurgedAt) return timing('EXPIRED')
      if (at < consentedSince) return timing('BEFORE_CONSENT')
      if (at < +window.start - SLACK_MS) return timing('OUTSIDE_SESSION')
      if (window.end && at > +window.end + SLACK_MS) return timing(shift?.endedAt && at > +shift.endedAt + SLACK_MS ? 'ASSIGNMENT_CHANGED' : 'OUTSIDE_SESSION')
      if (window.excluded.some(([from, to]) => at > +from + SLACK_MS && at < +to - SLACK_MS)) return timing('ASSIGNMENT_CHANGED')
      if (held >= config.maxSamplesPerSession) return rejected('SESSION_FULL')
      held++
      const row = { driverId, sessionId: session.id, eventId: value.eventId, source, sequence: value.sequence, observedAt, clockOffsetMs: offset, latitude: value.latitude, longitude: value.longitude, accuracyM: value.accuracyM, speedMps: value.speedMps, speedAccuracyMps: value.speedAccuracyMps, bearingDeg: value.bearingDeg, qualityFlags: value.qualityFlags }
      rows.push(row); pending.set(value.eventId, row)
      return { eventId, status: 'STORED' }
    }
    const results = parsed.map(judge)
    if (rows.length) {
      await tx.pulseSample.createMany({ data: rows })
      await tx.pulseSession.update({ where: { id: session.id }, data: { dirty: true } })
    }
    const count = (status: PulseResult['status']) => results.filter(row => row.status === status).length
    const row = prior ?? await tx.pulseBatch.create({ data: { driverId, sessionId: session.id, batchId: input.batchId, payloadHash, producerId: input.producer.id, producerType: input.producer.type, via: principal.via ?? 'DIRECT', results: {}, complete: false } })
    const receipt: PulseReceipt = {
      receiptId: row.id,
      batchId: input.batchId,
      sessionId: session.id,
      receivedAt: row.receivedAt.toISOString(),
      counts: { stored: count('STORED'), duplicate: count('DUPLICATE'), rejected: count('REJECTED'), retry: count('RETRY') },
      results,
    }
    // A batch with anything left open is judged again when it returns.
    await tx.pulseBatch.update({ where: { id: row.id }, data: { results: receipt, complete: !receipt.counts.retry } })
    return receipt
  }, { timeout: 30_000, maxWait: 10_000 })
}
