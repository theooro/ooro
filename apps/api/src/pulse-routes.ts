import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from './prisma.js'
import { authenticateDisplay, requireAuth, requirePermission, response } from './http.js'
import { ApiError, forbidden } from './errors.js'
import { lockDriver, missingConsents } from './domain/driver-consent.js'
import { pulseConfig } from './domain/pulse.js'
import { PULSE_CONSENT_VERSION, PULSE_PURPOSE, pulseConsent, pulseConsentCollectable, pulseConsentHash, pulseDocument } from './domain/pulse-consent.js'
import { purgePulse, sweepPulse } from './domain/pulse-store.js'
import { assertPulseEnabled, ingestPulseBatch } from './pulse-ingest.js'

async function driver(request: FastifyRequest) {
  assertPulseEnabled()
  const auth = await requireAuth(request)
  if (auth.role !== 'DRIVER' || !auth.driverId) throw forbidden('Driver account required')
  return { driverId: auth.driverId, userId: auth.userId }
}

async function consentView(driverId: string) {
  const config = pulseConfig()
  const { state, latest } = await pulseConsent(prisma, driverId, config)
  return {
    state, changedAt: latest?.createdAt ?? null, version: PULSE_CONSENT_VERSION, locale: 'en', draft: true,
    collectable: pulseConsentCollectable(), contentHash: pulseConsentHash(config), ...pulseDocument(config),
  }
}

/** Figures for one trip. No coordinates and no samples, for the driver or for staff. */
const trip = {
  id: true, source: true, startedAt: true, vehicleId: true, organizationId: true, dutySessionId: true, shiftId: true, samplesPurgedAt: true,
  summary: { select: { algorithmVersion: true, computedAt: true, windowStart: true, windowEnd: true, final: true, durationSeconds: true, coveredSeconds: true, coverage: true, sampleCount: true, usableCount: true, distanceMeters: true, medianSpeedMps: true, p85SpeedMps: true, accelerations: true, brakings: true, turns: true, eventSeconds: true, confidence: true, flags: true } },
} satisfies Prisma.PulseSessionSelect

const page = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.uuid().optional() })
async function trips(where: Prisma.PulseSessionWhereInput, { limit, cursor }: z.infer<typeof page>) {
  const rows = await prisma.pulseSession.findMany({ where, select: trip, orderBy: [{ startedAt: 'desc' }, { id: 'desc' }], take: limit + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) })
  return { trips: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1]!.id : null }
}

/** Resolve only the currently paired screen's own active assignment. No phone credential is accepted. */
async function screen(request: FastifyRequest) {
  assertPulseEnabled()
  const display = await authenticateDisplay(request)
  if (display.pairingStatus !== 'PAIRED') throw forbidden('Paired screen required')
  const shift = await prisma.driverShift.findFirst({ where: { displayId: display.id, endedAt: null }, orderBy: { startedAt: 'desc' } })
  const duty = shift && await prisma.dutySession.findFirst({ where: { driverId: shift.driverId, displayId: display.id, vehicleId: shift.vehicleId, status: 'ACTIVE' }, orderBy: { startedAt: 'desc' } })
  const owner = shift && await prisma.driver.findFirst({ where: { id: shift.driverId, user: { accountStatus: 'ACTIVE' } }, select: { userId: true } })
  const access = shift && await prisma.driverAccess.findFirst({ where: { id: shift.accessId, driverId: shift.driverId, displayId: display.id, vehicleId: shift.vehicleId, revokedAt: null }, select: { id: true } })
  if (!shift || !duty || !owner || !access) throw new ApiError('PULSE_ASSIGNMENT_REQUIRED', 'An active screen shift and duty are required', 403)
  return { display, shift, duty, principal: { driverId: shift.driverId, userId: owner.userId, displayId: display.id } }
}

export function registerPulse(app: FastifyInstance) {
  app.get('/api/device/pulse/context', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store, max-age=0')
    const { display, shift, duty } = await screen(request)
    const consent = await pulseConsent(prisma, shift.driverId, pulseConfig())
    if ((await missingConsents(prisma, shift.driverId)).length) throw new ApiError('CONSENT_REQUIRED', 'Location consent is required', 403)
    if (consent.state !== 'GRANTED') throw new ApiError('PULSE_CONSENT_REQUIRED', 'Optional Pulse consent is required', 403)
    // Context is permission to collect optional telemetry for at most 90 seconds, never an ad lease.
    return response(request, { schemaVersion: 1, producer: { id: display.deviceId, type: 'SCREEN_NATIVE' }, dutySessionId: duty.id, shiftId: shift.id, consentVersion: PULSE_CONSENT_VERSION, expiresAt: new Date(Date.now() + 20_000), serverTime: new Date(), source: 'SCREEN' })
  })
  app.post('/api/device/pulse/batches', { bodyLimit: 256 * 1024 }, async request => {
    const { principal } = await screen(request)
    return response(request, await ingestPulseBatch({ ...principal, via: 'DIRECT', deviceTime: request.headers['x-ooro-device-time'] }, request.body))
  })

  app.get('/api/driver/pulse/consent', async request => response(request, await consentView((await driver(request)).driverId)))

  app.post('/api/driver/pulse/consent', async request => {
    const { driverId, userId } = await driver(request)
    const input = z.object({ version: z.number().int(), locale: z.literal('en'), contentHash: z.string().length(64) }).strict().parse(request.body)
    const config = pulseConfig()
    if (!pulseConsentCollectable()) throw new ApiError('CONSENT_NOT_APPROVED', 'Consent cannot be collected until the wording is approved', 503)
    if (input.version !== PULSE_CONSENT_VERSION || input.contentHash !== pulseConsentHash(config)) throw new ApiError('CONSENT_VERSION_CHANGED', 'The wording has changed. Read it again.', 409)
    await prisma.$transaction(async tx => {
      await lockDriver(tx, driverId)
      if ((await pulseConsent(tx, driverId, config)).state === 'GRANTED') return
      const event = await tx.driverConsentEvent.create({ data: { driverId, purpose: PULSE_PURPOSE, ...input, action: 'GRANTED', source: 'DRIVER_APP' } })
      await tx.auditLog.create({ data: { actorId: userId, actorRole: 'DRIVER', action: 'PULSE_CONSENT_GRANTED', entityType: 'DriverConsentEvent', entityId: event.id, after: { version: input.version }, requestId: request.id } })
    })
    return response(request, await consentView(driverId))
  })

  app.post('/api/driver/pulse/consent/withdraw', async request => {
    const { driverId, userId } = await driver(request)
    z.object({}).strict().parse(request.body ?? {})
    const config = pulseConfig()
    await prisma.$transaction(async tx => {
      await lockDriver(tx, driverId)
      const { latest } = await pulseConsent(tx, driverId, config)
      if (latest?.action !== 'GRANTED') return
      const event = await tx.driverConsentEvent.create({ data: { driverId, purpose: PULSE_PURPOSE, version: latest.version, locale: latest.locale, contentHash: latest.contentHash, action: 'WITHDRAWN', source: 'DRIVER_APP' } })
      // Samples, batches and summaries go with their sessions. The consent history stays.
      const deletedSessions = config.deleteOnWithdrawal ? (await tx.pulseSession.deleteMany({ where: { driverId } })).count : 0
      await tx.auditLog.create({ data: { actorId: userId, actorRole: 'DRIVER', action: 'PULSE_CONSENT_WITHDRAWN', entityType: 'DriverConsentEvent', entityId: event.id, after: { deletedSessions }, requestId: request.id } })
    }, { timeout: 60_000 })
    return response(request, await consentView(driverId))
  })

  app.post('/api/driver/pulse/batches', { bodyLimit: 256 * 1024 }, async request => {
    const principal = await driver(request)
    return response(request, await ingestPulseBatch({ ...principal, via: 'DIRECT', deviceTime: request.headers['x-ooro-device-time'] }, request.body))
  })

  app.get('/api/driver/pulse/trips', async request => {
    const { driverId } = await driver(request)
    return response(request, await trips({ driverId }, page.parse(request.query)))
  })

  app.get('/api/admin/pulse', async request => {
    assertPulseEnabled()
    const auth = await requirePermission(request, 'pulse:read')
    const query = page.extend({ from: z.iso.date().optional(), to: z.iso.date().optional(), vehicleId: z.uuid().optional(), organizationId: z.uuid().optional(), source: z.enum(['PHONE', 'SCREEN']).default('PHONE') }).parse(request.query)
    // Dates are days in India, where the fleet is.
    const day = (value: string, after = 0) => new Date(Date.parse(`${value}T00:00:00+05:30`) + after * 86_400_000)
    const where: Prisma.PulseSessionWhereInput = {
      source: query.source, vehicleId: query.vehicleId, organizationId: query.organizationId,
      startedAt: { ...(query.from ? { gte: day(query.from) } : {}), ...(query.to ? { lt: day(query.to, 1) } : {}) },
    }
    const [list, sessions, figures] = await Promise.all([
      trips(where, query),
      prisma.pulseSession.count({ where }),
      prisma.pulseTripSummary.aggregate({ where: { session: where }, _count: { _all: true, distanceMeters: true }, _sum: { distanceMeters: true, durationSeconds: true, coveredSeconds: true } }),
    ])
    const vehicleIds = [...new Set(list.trips.flatMap(row => row.vehicleId ? [row.vehicleId] : []))]
    const vehicles = new Map((await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } })).map(row => [row.id, row.registrationNumber]))
    await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'PULSE_VIEWED', entityType: 'PulseReport', entityId: 'pulse', after: { source: query.source, from: query.from, to: query.to, vehicleId: query.vehicleId, organizationId: query.organizationId, returned: list.trips.length }, requestId: request.id } })
    const duration = figures._sum.durationSeconds ?? 0
    return response(request, {
      asOf: new Date(), source: query.source,
      totals: {
        trips: sessions,
        summarised: figures._count._all,
        withDistance: figures._count.distanceMeters,
        distanceMeters: figures._sum.distanceMeters,
        durationSeconds: duration,
        coveredSeconds: figures._sum.coveredSeconds ?? 0,
        coverage: duration ? (figures._sum.coveredSeconds ?? 0) / duration : null,
      },
      nextCursor: list.nextCursor,
      trips: list.trips.map(row => ({ ...row, registrationNumber: row.vehicleId ? vehicles.get(row.vehicleId) ?? null : null })),
    })
  })
}

/**
 * Background work for one API process: bring summaries up to date while Pulse is on, and apply
 * retention whether or not it is, so switching it off never keeps data longer.
 */
export function startPulseWorkers(background: () => boolean, failed: (error: unknown) => void) {
  let busy = false
  const run = (work: () => Promise<unknown>) => {
    if (busy || !background()) return
    busy = true
    void work().catch(failed).finally(() => { busy = false })
  }
  const timers = [
    setInterval(() => { if (process.env.OORO_PULSE_ENABLED === 'true') run(() => sweepPulse(prisma)) }, 60_000),
    setInterval(() => run(() => purgePulse(prisma)), 3_600_000),
  ]
  for (const timer of timers) timer.unref()
  return () => timers.forEach(clearInterval)
}
