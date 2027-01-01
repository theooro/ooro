import { passengerWebUrl } from './domain/passenger-links.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Prisma, DriverShift } from '@prisma/client'
import { z } from 'zod'
import { prisma } from './prisma.js'
import {
  authenticateDisplay,
  hashSecret,
  randomSecret,
  requireAuth,
  requirePermission,
  response,
} from './http.js'
import { ApiError, forbidden, notFound } from './errors.js'
import { DISPLAY_COMMAND_OPEN_STATES } from './domain/display-command.js'
import { getDisplayConnectivity } from './domain/display-health.js'
import { expired } from './domain/driver-activation.js'
import { lockDriver, missingConsents, trackingConsentedSince, onPhoneClock } from './domain/driver-consent.js'

type Tx = Prisma.TransactionClient
const uuid = z.string().uuid()
const time = z.iso.datetime({ offset: true }).transform((s) => new Date(s))
const conflict = () =>
  new ApiError(
    'STALE_ASSIGNMENT',
    'Refresh your assignment and ride state',
    409,
  )
async function driver(r: FastifyRequest) {
  const a = await requireAuth(r)
  if (a.role !== 'DRIVER' || !a.driverId) throw forbidden()
  if (
    !(await prisma.driver.findFirst({
      where: {
        id: a.driverId,
        userId: a.userId,
        user: { accountStatus: 'ACTIVE' },
      },
    }))
  )
    throw forbidden()
  return a.driverId
}
async function validate(
  tx: Tx,
  p: { driverId: string; vehicleId: string; displayId: string },
) {
  const d = await tx.driver.findFirst({
    where: {
      id: p.driverId,
      onboardingStatus: 'APPROVED',
      user: { accountStatus: 'ACTIVE' },
    },
  })
  const screen = await tx.display.findFirst({
    where: {
      id: p.displayId,
      vehicleId: p.vehicleId,
      state: { in: ['READY', 'ACTIVE', 'PLAYING', 'IDLE'] },
      deviceTokenHash: { not: null },
      vehicle: { status: { in: ['VERIFIED', 'ACTIVE'] } },
    },
    include: { vehicle: true },
  })
  if (!d || !screen?.vehicle)
    throw forbidden('Approved driver and paired vehicle required')
  const certificate = screen.vehicle.rcDocumentId ? await tx.kycDocument.findUnique({ where: { id: screen.vehicle.rcDocumentId } }) : null
  if (screen.vehicle.rcDocumentId && (certificate?.status !== 'VERIFIED' || expired(certificate))) throw forbidden('The vehicle registration certificate is no longer valid')
  return screen
}
export async function validShift(tx: Tx, s: DriverShift | null) {
  if (!s || s.endedAt) throw conflict()
  const screen = await validate(tx, s)
  if (
    screen.vehicle?.fleetOrganizationId !== s.organizationId ||
    !(await tx.driverAccess.findFirst({
      where: { id: s.accessId, revokedAt: null },
    }))
  )
    throw conflict()
  return s
}
type Actor = { userId: string; role: string }
async function close(tx: Tx, s: DriverShift, now: Date, actor: Actor, requestId: string) {
  await tx.ride.updateMany({
    where: { shiftId: s.id, completedAt: null },
    data: { state: 'CANCELLED', completedAt: now },
  })
  await tx.displayCommand.updateMany({
    where: {
      displayId: s.displayId,
      commandType: 'TEMPORARY_DIM',
      status: { in: DISPLAY_COMMAND_OPEN_STATES },
    },
    data: { status: 'CANCELLED' },
  })
  await tx.driverShift.update({ where: { id: s.id }, data: { endedAt: now } })
  await auditShift(tx, 'DRIVER_SHIFT_ENDED', s, actor, requestId)
}
const auditShift = (tx: Tx, action: string, s: DriverShift, actor: Actor, requestId: string) =>
  tx.auditLog.create({
    data: {
      actorId: actor.userId,
      actorRole: actor.role,
      action,
      entityType: 'DriverShift',
      entityId: s.id,
      after: { driverId: s.driverId, vehicleId: s.vehicleId, displayId: s.displayId },
      requestId,
    },
  })
const requireConsent = async (tx: Tx, driverId: string) => {
  if ((await missingConsents(tx, driverId)).length) throw new ApiError('CONSENT_REQUIRED', 'Consent is required to go on duty and record rides', 403)
}
/** Takes the driver off any screen shift, cancelling its open rides. */
export async function endDriverShifts(tx: Tx, driverId: string, actor: Actor, requestId: string) {
  for (const shift of await tx.driverShift.findMany({ where: { driverId, endedAt: null } })) await close(tx, shift, new Date(), actor, requestId)
}
/** Ends shifts and withdraws grants when an administrator takes a screen or vehicle away. */
export async function revokeDriverAccess(
  tx: Tx,
  where: Prisma.DriverAccessWhereInput,
  actor: Actor,
  requestId: string,
) {
  const now = new Date()
  for (const row of await tx.driverAccess.findMany({ where: { ...where, revokedAt: null } })) {
    const shift = await tx.driverShift.findFirst({ where: { accessId: row.id, endedAt: null } })
    if (shift) await close(tx, shift, now, actor, requestId)
    await tx.driverAccess.update({ where: { id: row.id }, data: { revokedAt: now } })
    await tx.auditLog.create({
      data: {
        actorId: actor.userId,
        actorRole: actor.role,
        action: 'REVOKE',
        entityType: 'DriverAccess',
        entityId: row.id,
        after: { driverId: row.driverId, vehicleId: row.vehicleId, displayId: row.displayId },
        requestId,
      },
    })
  }
}
export function registerAssignments(app: FastifyInstance) {
  app.post('/api/v1/device/passenger', async (r) => {
    const screen = await authenticateDisplay(r)
    const { action } = z
      .object({ action: z.enum(['LOST_ITEM', 'ISSUE', 'DIM_REQUEST']) })
      .parse(r.body)
    const token = randomSecret()
    const expiresAt = new Date(
      Date.now() + (action === 'DIM_REQUEST' ? 120000 : 600000),
    )
    await prisma.$transaction(
      async (tx) => {
        const s = await tx.driverShift.findFirst({ where: { displayId: screen.id, endedAt: null } })
        if (action === 'DIM_REQUEST') await validShift(tx, s)
        if (
          (await tx.passengerAction.count({
            where: {
              displayId: screen.id,
              createdAt: { gt: new Date(Date.now() - 60000) },
            },
          })) >= 10
        )
          throw new ApiError('RATE_LIMIT', 'Too many requests', 429)
        await tx.passengerAction.create({
          data: {
            displayId: screen.id,
            shiftId: s?.id,
            tokenHash: hashSecret(token),
            action,
            expiresAt,
          },
        })
      },
      { isolationLevel: 'Serializable' },
    )
    return response(r, { token, action, expiresAt, url: passengerWebUrl(token, action) })
  })
  app.post('/api/v1/passenger', async (r) => {
    const p = z
      .object({
        token: z.string().length(64),
        description: z.string().trim().min(1).max(1000).optional(),
        contact: z.string().trim().min(3).max(150).optional(),
      })
      .parse(r.body)
    return response(
      r,
      await prisma.$transaction(
        async (tx) => {
          const row = await tx.passengerAction.findFirst({
            where: {
              tokenHash: hashSecret(p.token),
              expiresAt: { gt: new Date() },
              status: 'ISSUED',
            },
            include: { shift: true },
          })
          if (!row) throw notFound()
          const dim = row.action === 'DIM_REQUEST'
          if (dim) await validShift(tx, row.shift)
          else if (!p.description || !p.contact)
            throw new ApiError(
              'INCOMPLETE',
              'Description and contact required',
              422,
            )
          await tx.passengerAction.update({
            where: { id: row.id, status: 'ISSUED' },
            data: {
              status: 'OPEN',
              submittedAt: new Date(),
              description: dim ? null : p.description,
              contact: dim ? null : p.contact,
            },
          })
          return { status: 'OPEN' }
        },
        { isolationLevel: 'Serializable' },
      ),
    )
  })
  app.get('/api/admin/v1/passenger', async (r) => {
    await requirePermission(r, 'operations:write')
    return response(
      r,
      await prisma.passengerAction.findMany({
        where: {
          status: { in: ['OPEN', 'ACKNOWLEDGED'] },
          action: { not: 'DIM_REQUEST' },
        },
        orderBy: { submittedAt: 'desc' },
        take: 100,
        select: {
          id: true,
          action: true,
          status: true,
          description: true,
          contact: true,
          createdAt: true,
          submittedAt: true,
          shift: true,
          displayId: true,
        },
      }),
    )
  })
  app.post('/api/admin/v1/passenger', async (r) => {
    const a = await requirePermission(r, 'operations:write')
    const { id, status } = z
      .object({ id: uuid, status: z.enum(['ACKNOWLEDGED', 'RESOLVED']) })
      .parse(r.body)
    return response(
      r,
      await prisma.$transaction(async (tx) => {
        const result = await tx.passengerAction.updateMany({
          where: {
            id,
            status: { in: ['OPEN', 'ACKNOWLEDGED'] },
            action: { not: 'DIM_REQUEST' },
          },
          data: { status },
        })
        if (!result.count) throw notFound()
        await tx.auditLog.create({
          data: {
            actorId: a.userId,
            actorRole: a.role,
            action: status,
            entityType: 'PassengerAction',
            entityId: id,
            requestId: r.id,
          },
        })
        return { status }
      }),
    )
  })
  app.get('/api/v1/driver/requests', async (r) => {
    const driverId = await driver(r)
    const s = await validShift(
      prisma,
      await prisma.driverShift.findFirst({
        where: { driverId, endedAt: null },
      }),
    )
    const requests = await prisma.passengerAction.findMany({
      where: {
        shiftId: s.id,
        status: 'OPEN',
        action: 'DIM_REQUEST',
        expiresAt: { gt: new Date() },
      },
      select: { id: true, expiresAt: true },
    })
    const commands = await prisma.displayCommand.findMany({
      where: {
        displayId: s.displayId,
        commandType: 'TEMPORARY_DIM',
        createdAt: { gte: s.startedAt },
      },
      select: { id: true, expiresAt: true, status: true, acknowledgedAt: true },
      orderBy: { createdAt: 'desc' },
      take: 10,
    })
    return response(r, { requests, commands })
  })
  app.get('/api/admin/v1/access', async (r) => {
    await requirePermission(r, 'operations:write')
    const { displayId } = z.object({ displayId: uuid }).parse(r.query)
    const rows = await prisma.driverAccess.findMany({ where: { displayId, revokedAt: null }, orderBy: { grantedAt: 'asc' } })
    const drivers = await prisma.driver.findMany({ where: { id: { in: rows.map((row) => row.driverId) } }, select: { id: true, user: { select: { name: true, phone: true } } } })
    const screen = await prisma.display.findUnique({ where: { id: displayId }, select: { vehicleId: true } })
    return response(r, { vehicleId: screen?.vehicleId ?? null, grants: rows.map((row) => {
      const user = drivers.find((candidate) => candidate.id === row.driverId)?.user
      return { id: row.id, driverId: row.driverId, vehicleId: row.vehicleId, name: user?.name ?? user?.phone ?? row.driverId }
    }) })
  })
  app.post('/api/admin/v1/access', async (r) => {
    const a = await requirePermission(r, 'operations:write')
    const { grant, ...p } = z
      .object({
        driverId: uuid,
        vehicleId: uuid,
        displayId: uuid,
        grant: z.boolean(),
      })
      .parse(r.body)
    return response(
      r,
      await prisma.$transaction(
        async (tx) => {
          const old = await tx.driverAccess.findFirst({
            where: { ...p, revokedAt: null },
          })
          if (grant) await validate(tx, p)
          if (!grant && !old) throw notFound()
          const now = new Date()
          const row = grant
            ? (old ?? (await tx.driverAccess.create({ data: p })))
            : await tx.driverAccess.update({
                where: { id: old!.id },
                data: { revokedAt: now },
              })
          if (!grant) {
            const s = await tx.driverShift.findFirst({
              where: { accessId: row.id, endedAt: null },
            })
            if (s) await close(tx, s, now, a, r.id)
          }
          await tx.auditLog.create({
            data: {
              actorId: a.userId,
              actorRole: a.role,
              entityId: row.id,
              entityType: 'DriverAccess',
              action: grant ? 'GRANT' : 'REVOKE',
              after: p,
              requestId: r.id,
            },
          })
          return row
        },
        { isolationLevel: 'Serializable' },
      ),
    )
  })
  app.get('/api/v1/driver/access', async (r) => {
    const driverId = await driver(r)
    const rows = await prisma.driverAccess.findMany({
      where: { driverId, revokedAt: null },
    })
    const result = []
    for (const row of rows) {
      try {
        const screen = await validate(prisma, row)
        const active = await prisma.driverShift.findFirst({
          where: { endedAt: null, vehicleId: row.vehicleId },
        })
        result.push({
          ...row,
          registration: screen.vehicle?.registrationNumber,
          deviceId: screen.deviceId,
          lastHeartbeatAt: screen.lastHeartbeatAt,
          connectivity: getDisplayConnectivity(
            screen.lastHeartbeatAt ?? undefined,
          ),
          activeShiftId: active?.id ?? null,
          mine: active?.accessId === row.id,
        })
      } catch (e) {
        if (!(e instanceof ApiError)) throw e
      }
    }
    return response(r, result)
  })
  app.post('/api/v1/driver/switch', async (r) => {
    const driverId = await driver(r)
    const p = z
      .object({
        accessId: uuid,
        expectedShiftId: uuid.nullable(),
        offDuty: z.boolean().default(false),
      })
      .parse(r.body)
    return response(
      r,
      await prisma.$transaction(
        async (tx) => {
          const access = await tx.driverAccess.findFirst({
            where: { id: p.accessId, driverId, revokedAt: null },
          })
          if (!access) throw forbidden()
          const { vehicleId, displayId } = access
          if (!p.offDuty) {
            await lockDriver(tx, driverId)
            await requireConsent(tx, driverId)
          }
          const active = await tx.driverShift.findFirst({
            where: { vehicleId, endedAt: null },
          })
          const now = new Date()
          if ((active?.id ?? null) !== p.expectedShiftId) throw conflict()
          if (p.offDuty && active?.accessId !== access.id) throw forbidden()
          if (!p.offDuty && active?.accessId === access.id)
            return validShift(tx, active)
          const actor = { userId: (await requireAuth(r)).userId, role: 'DRIVER' }
          if (active) await close(tx, active, now, actor, r.id)
          if (p.offDuty) return { offDuty: true }
          const screen = await validate(tx, access)
          const started = await tx.driverShift.create({
            data: {
              accessId: access.id,
              driverId,
              vehicleId,
              displayId,
              organizationId: screen.vehicle?.fleetOrganizationId,
              startedAt: now,
            },
          })
          await auditShift(tx, 'DRIVER_SHIFT_STARTED', started, actor, r.id)
          return started
        },
        { isolationLevel: 'Serializable' },
      ),
    )
  })
  app.post('/api/v1/driver/rides', async (r) => {
    const driverId = await driver(r)
    const p = z
      .object({
        shiftId: uuid,
        requestId: uuid,
        provider: z.string().trim().min(1).max(60),
        startedAt: time,
      })
      .parse(r.body)
    return response(
      r,
      await prisma.$transaction(
        async (tx) => {
          await lockDriver(tx, driverId)
          await requireConsent(tx, driverId)
          const s = await validShift(
            tx,
            await tx.driverShift.findFirst({
              where: { id: p.shiftId, driverId },
            }),
          )
          const prior = await tx.ride.findFirst({
            where: { manualRequestId: p.requestId, shiftId: s.id, driverId },
          })
          if (prior) return prior
          if (p.startedAt < s.startedAt || p.startedAt > new Date())
            throw conflict()
          return tx.ride.create({
            data: {
              manualRequestId: p.requestId,
              shiftId: s.id,
              driverId,
              vehicleId: s.vehicleId,
              displayId: s.displayId,
              source: 'DRIVER_CONFIRMED',
              state: 'ACTIVE_UNVERIFIED',
              provider: p.provider,
              startedAt: p.startedAt,
            },
          })
        },
        { isolationLevel: 'Serializable' },
      ),
    )
  })
  app.post('/api/v1/driver/sync', async (r) => {
    const driverId = await driver(r)
    const p = z
      .object({
        rideId: uuid,
        points: z.array(z.unknown()).max(500),
        completedAt: time.optional(),
      })
      .parse(r.body)
    return response(
      r,
      await prisma.$transaction(
        async (tx) => {
          const ride = await tx.ride.findFirst({
            where: { id: p.rideId, driverId, source: 'DRIVER_CONFIRMED' },
          })
          if (!ride?.shiftId || !ride.startedAt) throw notFound()
          await validShift(
            tx,
            await tx.driverShift.findUnique({ where: { id: ride.shiftId } }),
          )
          const grantedSince = onPhoneClock(+((await trackingConsentedSince(tx, driverId)) ?? Infinity), r.headers['x-ooro-device-time'])
          const end = ride.completedAt ?? p.completedAt ?? new Date()
          if (
            end < ride.startedAt ||
            end > new Date() ||
            (p.completedAt && +p.completedAt !== +end)
          )
            throw conflict()
          const points = p.points.map(
            (x) =>
              z
                .object({
                  sampleId: uuid,
                  occurredAt: time,
                  latitude: z.number().min(-90).max(90),
                  longitude: z.number().min(-180).max(180),
                  accuracy: z.number().nonnegative(),
                })
                .safeParse(x).data,
          )
          const valid = points.filter(
            (x) =>
              !!x &&
              +x.occurredAt >= grantedSince &&
              x.occurredAt >= ride.startedAt! &&
              x.occurredAt <= end,
          )
          await tx.rideLocation.createMany({
            data: valid.map((x) => ({ ...x!, rideId: ride.id })),
            skipDuplicates: true,
          })
          const saved = await tx.rideLocation.findMany({
            where: {
              rideId: ride.id,
              sampleId: { in: valid.map((x) => x!.sampleId) },
            },
          })
          if (p.completedAt && !ride.completedAt)
            await tx.ride.update({
              where: { id: ride.id },
              data: { completedAt: end, state: 'COMPLETED' },
            })
          return {
            trackingAllowed: Number.isFinite(grantedSince),
            completedAt: ride.completedAt ?? p.completedAt,
            results: points.map((x) => ({
              sampleId: x?.sampleId,
              accepted:
                !!x &&
                saved.some(
                  (y) =>
                    y.sampleId === x.sampleId &&
                    +x.occurredAt === +y.occurredAt &&
                    x.latitude === y.latitude &&
                    x.longitude === y.longitude &&
                    x.accuracy === y.accuracy,
                ),
            })),
          }
        },
        { isolationLevel: 'Serializable' },
      ),
    )
  })
  app.post('/api/admin/v1/brightness', async (r) => {
    const actor = await requirePermission(r, 'device:write')
    const percent = z.number().int().min(1).max(100)
    const minute = z.number().int().min(0).max(1439)
    const { displayId, requestId, ...plan } = z.object({
      displayId: uuid, requestId: uuid, day: percent, night: percent, start: minute, end: minute,
    }).strict().parse(r.body)
    const commandType = 'WINDOW_SCHEDULE'
    const idempotencyKey = 'window:' + requestId
    return response(r, await prisma.$transaction(async tx => {
      const display = await tx.display.findUnique({ where: { id: displayId } })
      if (!display || !display.deviceTokenHash || ['DISABLED', 'DELETED', 'UNPAIRED'].includes(display.state))
        throw conflict()
      const tags = display.tags
      const minimumPercent = Number(tags.find(t => /^dim-floor-[1-9][0-9]?$/.test(t))?.slice(10))
      const maximumPercent = Number(tags.find(t => /^dim-max-([1-9][0-9]?|100)$/.test(t))?.slice(8))
      if (!minimumPercent || !maximumPercent || plan.start === plan.end ||
          [plan.day, plan.night].some(n => n < minimumPercent || n > maximumPercent))
        throw new ApiError('INVALID_BRIGHTNESS', 'Check calibrated floor, maximum and schedule', 409)
      const prior = await tx.displayCommand.findUnique({ where: { displayId_idempotencyKey: { displayId, idempotencyKey } } })
      if (prior) {
        const payload = prior.payload as Prisma.JsonObject
        if (prior.commandType !== commandType || Object.entries(plan).some(([k,v]) => payload[k] !== v)) throw conflict()
        return prior
      }
      const previous = await tx.displayCommand.findFirst({ where: { displayId, commandType }, orderBy: { createdAt: 'desc' } })
      const version = Math.max(Date.now(), Number((previous?.payload as Prisma.JsonObject)?.version ?? 0) + 1)
      await tx.displayCommand.updateMany({
        where: { displayId, commandType: { in: [commandType, 'TEMPORARY_DIM'] }, status: { in: DISPLAY_COMMAND_OPEN_STATES } },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      })
      const command = await tx.displayCommand.create({ data: {
        displayId, commandType, idempotencyKey, expiresAt: new Date(Date.now() + 900000),
        payload: { ...plan, minimumPercent, maximumPercent, version },
      } })
      await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role,
        entityId: displayId, entityType: 'Display', action: 'WINDOW_SCHEDULE_QUEUED',
        after: { commandId: command.id, version }, requestId: r.id } })
      return command
    }, { isolationLevel: 'Serializable' }))
  })
  app.post('/api/v1/driver/dim', async (r) => {
    const driverId = await driver(r)
    const { userId } = await requireAuth(r)
    const { shiftId } = z.object({ shiftId: uuid }).parse(r.body)
    return response(
      r,
      await prisma.$transaction(
        async (tx) => {
          const s = await validShift(
            tx,
            await tx.driverShift.findFirst({
              where: { id: shiftId, driverId },
            }),
          )
          const displayId = s.displayId,
            commandType = 'TEMPORARY_DIM'
          const display = await tx.display.findUnique({
            where: { id: displayId },
            select: { tags: true },
          })
          const calibration = display?.tags.find((tag) =>
            /^dim-floor-(?:[1-9]|[1-9][0-9])$/.test(tag),
          )
          if (!calibration)
            throw new ApiError(
              'UNSUPPORTED',
              'Calibrated dimming unavailable',
              409,
            )
          const minimumPercent = Number(calibration.split('-')[2])
          if (
            await tx.displayCommand.count({
              where: {
                displayId,
                commandType,
                createdAt: { gt: new Date(Date.now() - 300000) },
              },
            })
          )
            throw new ApiError(
              'RATE_LIMIT',
              'Wait five minutes between requests',
              429,
            )
          const command = await tx.displayCommand.create({
            data: {
              displayId,
              commandType,
              expiresAt: new Date(Date.now() + 120000),
              payload: {
                preset: 'SAFE_REDUCTION',
                minimumPercent,
                reductionPercent: 10,
                priority: 'BELOW_SAFETY_POLICY',
                restoreSchedule: true,
                requireCalibration: true,
              },
            },
          })
          await tx.auditLog.create({
            data: {
              actorId: userId,
              actorRole: 'DRIVER',
              action: 'TEMPORARY_DIM_QUEUED',
              entityType: 'Display',
              entityId: displayId,
              after: {
                commandId: command.id,
                shiftId,
                vehicleId: s.vehicleId,
                reductionPercent: 10,
                minimumPercent,
                expiresAt: command.expiresAt,
              },
              requestId: r.id,
            },
          })
          return command
        },
        { isolationLevel: 'Serializable' },
      ),
    )
  })
  app.get('/api/admin/v1/shifts', async (r) => {
    await requirePermission(r, 'ride:read')
    const { displayId } = z.object({ displayId: uuid }).parse(r.query)
    const shifts = await prisma.driverShift.findMany({
      where: { displayId },
      orderBy: { startedAt: 'desc' },
      take: 50,
    })
    const active = shifts.find((s) => !s.endedAt)
    const screen = await prisma.display.findUnique({
      where: { id: displayId },
      select: { lastHeartbeatAt: true, vehicleId: true },
    })
    const latest =
      active && screen?.vehicleId === active.vehicleId
        ? await prisma.displayLocationEvent.findFirst({
            where: { displayId, occurredAt: { gte: active.startedAt } },
            orderBy: { occurredAt: 'desc' },
          })
        : null
    const consented = active ? await trackingConsentedSince(prisma, active.driverId) : null
    const phone =
      active && consented && screen?.vehicleId === active.vehicleId
        ? await prisma.rideLocation.findFirst({
            where: { ride: { shiftId: active.id }, occurredAt: {
              gte: new Date(Math.max(+active.startedAt, +consented)),
            } },
            orderBy: { occurredAt: 'desc' },
          })
        : null
    const health = (point: { occurredAt: Date } | null) =>
      !point
        ? 'MISSING'
        : +point.occurredAt > Date.now() || Date.now() - +point.occurredAt > 30000
          ? 'STALE'
          : 'FRESH'
    if (z.object({ summary: z.string().optional() }).parse(r.query).summary === '1') {
      return response(r, {
        connectivity: getDisplayConnectivity(screen?.lastHeartbeatAt ?? undefined),
        brightness: await prisma.displayCommand.findFirst({
          where: { displayId, commandType: { in: ['TEMPORARY_DIM', 'WINDOW_SCHEDULE'] } },
          orderBy: { createdAt: 'desc' },
          select: { commandType: true, status: true, acknowledgedAt: true, expiresAt: true, payload: true },
        }),
        shifts: shifts.map(({ id, vehicleId, startedAt, endedAt }) => ({ id, vehicleId, startedAt, endedAt })),
        screenGps: { status: health(latest), captured: latest?.occurredAt, received: latest?.receivedAt, accuracy: latest?.accuracyMeters },
        phoneGps: { status: health(phone), captured: phone?.occurredAt, received: phone?.receivedAt, accuracy: phone?.accuracy },
      })
    }
    return response(r, {
      shifts,
      screen,
      connectivity: getDisplayConnectivity(
        screen?.lastHeartbeatAt ?? undefined,
      ),
      screenGps: { point: latest, status: health(latest) },
      phoneGps: { point: phone, status: health(phone) },
    })
  })
}
