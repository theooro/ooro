import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { missingConsents } from './domain/driver-consent.js'
import { prisma } from './prisma.js'
import {
  authenticateDisplay,
  hashSecret,
  randomSecret,
  requireRoles,
  response,
} from './http.js'
import { ApiError, forbidden, notFound } from './errors.js'
import { validShift } from './assignments.js'

const uuid = z.string().uuid()
const fields = z.enum([
  'latitude',
  'longitude',
  'accuracyMeters',
  'occurredAt',
  'receivedAt',
])
const playback = z.object({
  eventId: z.string().min(1).max(256),
  rideId: uuid.optional(),
  campaignSessionId: uuid.optional(),
  campaignId: z.string().optional(),
  creativeId: z.string().optional(),
  assetId: z.string().optional(),
  eventType: z.string().min(1),
  timestamp: z.coerce.date().optional(),
  position: z.number().int().optional(),
  duration: z.number().int().optional(),
  manifestVersion: z.number().int().optional(),
  playerVersion: z.string().optional(),
  errorCode: z.string().optional(),
})
async function receive(displayId: string, raw: unknown) {
  const parsed = playback.safeParse(raw)
  if (!parsed.success) return { status: 'INVALID' }
  const { timestamp, ...event } = parsed.data
  const { eventId, rideId, campaignSessionId } = event
  if (
    rideId &&
    !(await prisma.ride.findFirst({ where: { id: rideId, displayId } }))
  )
    return { eventId, status: 'INVALID' }
  if (
    campaignSessionId &&
    !(await prisma.campaignSession.findFirst({
      where: { id: campaignSessionId, displayId, rideId },
    }))
  )
    return { eventId, status: 'INVALID' }
  const inserted = await prisma.playbackEvent.createMany({
    data: [{ ...event, displayId, occurredAt: timestamp ?? new Date() }],
    skipDuplicates: true,
  })
  if (inserted.count) return { eventId, status: 'ACCEPTED' }
  const saved = await prisma.playbackEvent.findUnique({ where: { eventId } })
  const same =
    saved &&
    saved.displayId === displayId &&
    (!timestamp || +timestamp === +saved.occurredAt) &&
    (Object.keys(playback.shape) as (keyof typeof playback.shape)[]).every(
      (key) => key === 'timestamp' || (event[key] ?? null) === saved[key],
    )
  return { eventId, status: same ? 'DUPLICATE' : 'CONFLICT' }
}
export function registerScreenEvents(app: FastifyInstance) {
  app.post('/api/playback/events', async (r) => {
    const screen = await authenticateDisplay(r)
    const { events } = z
      .object({ events: z.array(z.unknown()).min(1).max(100) })
      .parse(r.body)
    const results = []
    for (const raw of events) results.push(await receive(screen.id, raw))
    return response(r, {
      accepted: results.filter((x) => x.status === 'ACCEPTED').length,
      results,
    })
  })
  app.post('/api/admin/v1/location-grants', async (r, reply) => {
    reply.header('cache-control', 'no-store')
    const actor = await requireRoles(r, ['SUPER_ADMIN'])
    const p = z
      .discriminatedUnion('action', [
        z.object({
          action: z.literal('ISSUE'),
          partner: z.string().trim().min(1).max(80),
          shiftId: uuid,
          fields: z.array(fields).min(1).max(5),
          ttlMinutes: z.number().int().min(1).max(1440),
        }),
        z.object({ action: z.literal('REVOKE'), id: uuid }),
      ])
      .parse(r.body)
    return response(
      r,
      await prisma.$transaction(async (tx) => {
        const token = randomSecret()
        if (p.action === 'ISSUE')
          await validShift(
            tx,
            await tx.driverShift.findUnique({ where: { id: p.shiftId } }),
          )
        else if (
          !(await tx.partnerLocationGrant.findUnique({ where: { id: p.id } }))
        )
          throw notFound()
        const row =
          p.action === 'ISSUE'
            ? await tx.partnerLocationGrant.create({
                data: {
                  partner: p.partner,
                  fields: p.fields,
                  shiftId: p.shiftId,
                  tokenHash: hashSecret(token),
                  expiresAt: new Date(Date.now() + 60000 * p.ttlMinutes),
                },
              })
            : await tx.partnerLocationGrant.update({
                where: { id: p.id },
                data: { revokedAt: new Date() },
              })
        await tx.auditLog.create({
          data: {
            actorId: actor.userId,
            actorRole: actor.role,
            entityType: 'PartnerLocationGrant',
            entityId: row.id,
            action: p.action,
            after: p,
            requestId: r.id,
          },
        })
        return {
          id: row.id,
          token: p.action === 'ISSUE' ? token : undefined,
          expiresAt: row.expiresAt,
          revokedAt: row.revokedAt,
        }
      }),
    )
  })
  app.get('/api/v1/partner/location', async (r, reply) => {
    reply.header('cache-control', 'no-store')
    const token = r.headers.authorization?.match(
      /^Bearer ([a-f0-9]{64})$/i,
    )?.[1]
    if (!token) throw forbidden()
    return response(
      r,
      await prisma.$transaction(async (tx) => {
        const now = new Date()
        const grant = await tx.partnerLocationGrant.findFirst({
          where: {
            tokenHash: hashSecret(token),
            revokedAt: null,
            expiresAt: { gt: now },
          },
        })
        if (!grant) throw forbidden()
        const shift = await validShift(
          tx,
          await tx.driverShift.findUnique({ where: { id: grant.shiftId } }),
        )
        // A shift can outlive consent: enforcement can begin, or the wording change, while it is open.
        if ((await missingConsents(tx, shift.driverId)).length) throw forbidden('Driver consent is required to share location')
        const changed = await tx.partnerLocationGrant.updateMany({
          where: {
            id: grant.id,
            revokedAt: null,
            OR: [
              { lastReadAt: null },
              { lastReadAt: { lt: new Date(+now - 5000) } },
            ],
          },
          data: { lastReadAt: now },
        })
        if (!changed.count)
          throw new ApiError(
            'RATE_LIMIT',
            'Wait five seconds between requests',
            429,
          )
        const point = await tx.displayLocationEvent.findFirst({
          where: {
            displayId: shift.displayId,
            occurredAt: {
              gte: new Date(
                Math.max(+shift.startedAt, +grant.createdAt, +now - 30000),
              ),
              lte: now,
            },
          },
          orderBy: { occurredAt: 'desc' },
        })
        return point
          ? Object.fromEntries(
              fields.options
                .filter((k) => grant.fields.includes(k))
                .map((k) => [k, point[k]]),
            )
          : null
      }),
    )
  })
}
