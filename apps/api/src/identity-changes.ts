import { createHash, randomInt } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { config } from './config.js'
import { prisma } from './prisma.js'
import { requireAuth, requirePermission, requireRoles, response, type AuthContext } from './http.js'
import { ApiError, forbidden, notFound } from './errors.js'
import { deliverOtp } from './domain/otp-delivery.js'
import { sendDriverEmailOtp } from './domain/transactional-email.js'
import { normalizeDriverEmail } from './domain/driver-auth.js'
import { supportedPhone } from './domain/phone-policy.js'
import { takeToken } from './domain/rate-limit.js'
import { holderInclude, release, squats } from './domain/driver-identity.js'

type Kind = 'phone' | 'email'
const contact = z.object({ kind: z.enum(['phone', 'email']), value: z.string().trim().min(5).max(254) })
const code = z.string().regex(/^\d{6}$/)
export const identityCodeHash = (destination: string, value: string) => createHash('sha256').update(`identity-change:${destination}:${value}`).digest('hex')

function normalizeContact(kind: Kind, value: string) {
  if (kind === 'email') {
    const email = normalizeDriverEmail(value)
    if (!z.string().email().safeParse(email).success) throw new ApiError('INVALID_EMAIL', 'Enter a valid e-mail address', 422)
    return email
  }
  const phone = supportedPhone(value)
  if (!phone) throw new ApiError('INVALID_PHONE', 'Enter a mobile number from a supported country', 422)
  return phone
}
/** Enough to recognise a contact in the audit log without copying it there. */
const masked = (value: string | null) => value === null ? null : value.includes('@') ? `${value.slice(0, 2)}***${value.slice(value.indexOf('@'))}` : `***${value.slice(-4)}`

async function driverAccount(auth: AuthContext) {
  if (!auth.driverId) throw forbidden('Driver account required')
  const driver = await prisma.driver.findUnique({ where: { id: auth.driverId }, include: { user: true } })
  if (!driver) throw notFound('Driver not found')
  return driver
}
async function assertUnclaimed(kind: Kind, value: string, userId: string) {
  const owner = await prisma.user.findFirst({ where: { [kind]: value, NOT: { id: userId } }, include: holderInclude })
  if (owner && !squats(owner, kind)) throw new ApiError('CONTACT_IN_USE', `That ${kind === 'phone' ? 'number' : 'e-mail address'} belongs to another account`, 409)
}
async function sendCode(channel: Kind, destination: string) {
  const value = channel === 'phone' && config.nodeEnv !== 'production' && config.devMockOtpEnabled ? config.devMockOtp : String(randomInt(100000, 1000000))
  if (channel === 'phone') await deliverOtp(destination, value)
  else await sendDriverEmailOtp(destination, value)
  return identityCodeHash(destination, value)
}

/** Writes a new login contact, ends other sessions and records who changed it. */
async function applyContact(request: FastifyRequest, target: { userId: string; driverId: string }, kind: Kind, value: string, actor: { userId: string; role: string }, action: string, extra: Record<string, string> = {}, keepSessionId?: string) {
  await prisma.$transaction(async tx => {
    const squatter = await tx.user.findFirst({ where: { [kind]: value, NOT: { id: target.userId } }, include: holderInclude })
    if (squatter && squats(squatter, kind)) await release(tx, squatter, kind)
    const before = await tx.user.findUniqueOrThrow({ where: { id: target.userId }, select: { phone: true, email: true } })
    await tx.user.update({ where: { id: target.userId }, data: kind === 'phone' ? { phone: value, phoneVerifiedAt: new Date() } : { email: value, emailVerifiedAt: new Date() } })
    if (kind === 'email') {
      await tx.driverAuthIdentity.upsert({ where: { driverId_provider: { driverId: target.driverId, provider: 'email' } }, update: { subject: value, email: value, verifiedAt: new Date() }, create: { driverId: target.driverId, userId: target.userId, provider: 'email', subject: value, email: value, verifiedAt: new Date() } })
    }
    await tx.session.updateMany({ where: { userId: target.userId, revokedAt: null, ...(keepSessionId ? { NOT: { id: keepSessionId } } : {}) }, data: { revokedAt: new Date() } })
    await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action, entityType: 'Driver', entityId: target.driverId, before: { [kind]: masked(before[kind]) }, after: { [kind]: masked(value), ...extra }, requestId: request.id } })
  })
}

const vehicleChange = z.object({ registrationNumber: z.string().trim().min(3).max(30).optional(), type: z.string().trim().min(2).max(40).optional(), cabType: z.string().trim().max(40).optional(), reason: z.string().trim().min(5).max(500) }).strict()
  .refine(input => input.registrationNumber || input.type || input.cabType, { message: 'Say what should change' })

export function registerIdentityChanges(app: FastifyInstance) {
  const body = <T>(request: FastifyRequest, schema: z.ZodType<T>) => {
    const parsed = schema.safeParse(request.body)
    if (!parsed.success) throw new ApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request', 422)
    return parsed.data
  }

  // A verified contact signs the driver in, so changing it needs the old one and the new one.
  app.post('/api/driver/identity/change/request', async (request, reply) => {
    const auth = await requireAuth(request); const driver = await driverAccount(auth)
    const input = body(request, contact); const value = normalizeContact(input.kind, input.value)
    const { user } = driver
    const channels: Array<[Kind, string | null, Date | null]> = [['phone', user.phone, user.phoneVerifiedAt], ['email', user.email, user.emailVerifiedAt]]
    const proof = [...channels].sort(([a]) => a === input.kind ? -1 : 1).find(([channel, address, verified]) => address && verified && (channel !== 'phone' || config.driverAuthPhoneEnabled))
    if (!proof) throw new ApiError('NO_VERIFIED_CONTACT', 'Ask OORO support to change this for you', 409)
    await assertUnclaimed(input.kind, value, user.id)
    for (const key of [`identity:driver:${driver.id}`, `identity:to:${value}`]) {
      if (!await takeToken(prisma, key, { limit: 3, windowSeconds: 3600, blockSeconds: 3600 })) throw new ApiError('OTP_RATE_LIMIT', 'Please wait before requesting another code', 429)
    }
    const [newCodeHash, currentCodeHash] = [await sendCode(input.kind, value), await sendCode(proof[0], proof[1]!)]
    await prisma.identityChange.updateMany({ where: { driverId: driver.id, consumedAt: null }, data: { consumedAt: new Date() } })
    await prisma.identityChange.create({ data: { driverId: driver.id, kind: input.kind, newValue: value, newCodeHash, currentCodeHash, currentValue: proof[1]!, expiresAt: new Date(Date.now() + 10 * 60_000) } })
    return reply.code(202).send(response(request, { confirmBy: proof[0], sentTo: masked(proof[1]) }))
  })

  app.post('/api/driver/identity/change/confirm', async (request, reply) => {
    const auth = await requireAuth(request); const driver = await driverAccount(auth)
    const input = body(request, contact.extend({ newCode: code, currentCode: code })); const value = normalizeContact(input.kind, input.value)
    const invalid = () => new ApiError('INVALID_OTP', 'Invalid or expired codes', 401)
    const change = await prisma.identityChange.findFirst({ where: { driverId: driver.id, kind: input.kind, newValue: value, consumedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } })
    if (!change) throw invalid()
    const counted = await prisma.identityChange.updateMany({ where: { id: change.id, consumedAt: null, attempts: { lt: 5 } }, data: { attempts: { increment: 1 } } })
    if (counted.count !== 1 || identityCodeHash(value, input.newCode) !== change.newCodeHash || identityCodeHash(change.currentValue, input.currentCode) !== change.currentCodeHash) throw invalid()
    await assertUnclaimed(input.kind, value, driver.userId)
    const claimed = await prisma.identityChange.updateMany({ where: { id: change.id, consumedAt: null }, data: { consumedAt: new Date() } })
    if (claimed.count !== 1) throw invalid()
    await applyContact(request, { userId: driver.userId, driverId: driver.id }, input.kind, value, auth, 'DRIVER_CONTACT_CHANGED', {}, auth.sessionId)
    return response(request, { changed: true })
  })

  // For a driver who has lost the old contact: staff check who they are, and say how.
  app.post('/api/admin/drivers/:driverId/identity', async (request) => {
    const actor = await requireRoles(request, ['ADMIN', 'SUPER_ADMIN'])
    const { driverId } = z.object({ driverId: z.string().uuid() }).parse(request.params)
    const input = body(request, contact.extend({ reason: z.string().trim().min(10).max(500) }))
    const value = normalizeContact(input.kind, input.value)
    const driver = await prisma.driver.findUnique({ where: { id: driverId }, include: { user: true } })
    if (!driver || driver.user.role !== 'DRIVER') throw notFound('Driver not found')
    await assertUnclaimed(input.kind, value, driver.userId)
    await applyContact(request, { userId: driver.userId, driverId }, input.kind, value, actor, 'DRIVER_CONTACT_CHANGED_BY_STAFF', { reason: input.reason })
    return response(request, { changed: true })
  })

  app.post('/api/vehicles/:vehicleId/change-requests', async (request, reply) => {
    const auth = await requireAuth(request); const driver = await driverAccount(auth)
    const { vehicleId } = z.object({ vehicleId: z.string().uuid() }).parse(request.params)
    const { reason, ...requested } = body(request, vehicleChange)
    const vehicle = await prisma.vehicle.findFirst({ where: { id: vehicleId, driverId: driver.id } })
    if (!vehicle) throw notFound('Vehicle not found')
    const created = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 FROM "Vehicle" WHERE id = ${vehicleId}::uuid FOR UPDATE`
      if (await tx.vehicleChangeRequest.count({ where: { vehicleId, status: 'PENDING' } })) throw new ApiError('CHANGE_PENDING', 'A change is already waiting for review', 409)
      const row = await tx.vehicleChangeRequest.create({ data: { vehicleId, requested, reason, requestedBy: auth.userId } })
      await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'VEHICLE_CHANGE_REQUESTED', entityType: 'Vehicle', entityId: vehicleId, after: requested, requestId: request.id } })
      return row
    })
    return reply.code(201).send(response(request, created))
  })

  app.get('/api/vehicles/:vehicleId/change-requests', async (request) => {
    const auth = await requireAuth(request); const driver = await driverAccount(auth)
    const { vehicleId } = z.object({ vehicleId: z.string().uuid() }).parse(request.params)
    return response(request, await prisma.vehicleChangeRequest.findMany({ where: { vehicleId, vehicle: { driverId: driver.id } }, orderBy: { createdAt: 'desc' }, take: 20 }))
  })

  app.get('/api/admin/network/vehicle-changes', async (request) => {
    await requirePermission(request, 'driver:read')
    const { skip } = z.object({ skip: z.coerce.number().int().min(0).default(0) }).parse(request.query)
    const where = { status: 'PENDING' }
    const [total, rows] = await Promise.all([
      prisma.vehicleChangeRequest.count({ where }),
      prisma.vehicleChangeRequest.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], skip, take: 50, include: { vehicle: { select: { registrationNumber: true, type: true, cabType: true, driver: { select: { user: { select: { name: true } } } } } } } }),
    ])
    return response(request, { total, rows })
  })

  app.post('/api/admin/network/vehicle-changes/:id/decision', async (request) => {
    const actor = await requireRoles(request, ['ADMIN', 'SUPER_ADMIN'])
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params)
    const input = body(request, z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: z.string().trim().min(5).max(500) }).strict())
    await prisma.$transaction(async tx => {
      const claimed = await tx.vehicleChangeRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', decidedBy: actor.userId, decisionNote: input.note, decidedAt: new Date() } })
      if (claimed.count !== 1) throw new ApiError('ALREADY_DECIDED', 'This request has already been decided', 409)
      const change = await tx.vehicleChangeRequest.findUniqueOrThrow({ where: { id }, include: { vehicle: true } })
      const requested = change.requested as { registrationNumber?: string; type?: string; cabType?: string }
      const before = { registrationNumber: change.vehicle.registrationNumber, type: change.vehicle.type, cabType: change.vehicle.cabType }
      if (input.decision === 'APPROVE') {
        if (requested.registrationNumber && await tx.vehicle.count({ where: { registrationNumber: requested.registrationNumber, NOT: { id: change.vehicleId } } })) throw new ApiError('REGISTRATION_IN_USE', 'Another vehicle already has that registration', 409)
        // The vehicle keeps its id, so assignments, rides, earnings and plays stay attached to it.
        await tx.vehicle.update({ where: { id: change.vehicleId }, data: requested })
      }
      await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: input.decision === 'APPROVE' ? 'VEHICLE_CHANGE_APPROVED' : 'VEHICLE_CHANGE_REJECTED', entityType: 'Vehicle', entityId: change.vehicleId, before, after: { ...requested, note: input.note }, requestId: request.id } })
    })
    return response(request, { decided: true })
  })
}
