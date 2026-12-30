import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { prisma } from './prisma.js'
import { requireRoles, response } from './http.js'
import { ApiError, notFound } from './errors.js'
import { MONEY_ROLES, PAYOUT_TARGETS, moveEarning, movePayout, reconcileDriver } from './domain/money-workflow.js'
import { openPayoutValue } from './domain/payout-data.js'

const id = z.object({ id: z.string().uuid() })
const reason = z.string().trim().min(3).max(500).optional()

const asJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item))

export function registerMoneyRoutes(app: FastifyInstance) {
  app.post('/api/admin/earnings/:id/:step', async (request, reply) => {
    const auth = await requireRoles(request, MONEY_ROLES)
    const params = id.extend({ step: z.enum(['verify', 'release', 'reverse']) }).parse(request.params)
    const input = z.object({ reason }).parse(request.body ?? {})
    return reply.send(response(request, asJson(await prisma.$transaction(tx => moveEarning(tx, params.id, params.step, auth, input.reason)))))
  })
  app.get('/api/admin/payout-methods', async (request, reply) => {
    await requireRoles(request, MONEY_ROLES)
    return reply.send(response(request, await prisma.payoutMethod.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 200, select: { id: true, driverId: true, type: true, maskedValue: true, status: true, createdAt: true } })))
  })
  // The only way to read account details, and every read is recorded.
  app.get('/api/admin/payout-methods/:id/value', async (request, reply) => {
    const auth = await requireRoles(request, MONEY_ROLES)
    const method = await prisma.payoutMethod.findUnique({ where: { id: id.parse(request.params).id } })
    if (!method) throw notFound('Payout method not found')
    const value = openPayoutValue(method.secretRef)
    if (!value) throw new ApiError('PAYOUT_DATA_UNAVAILABLE', 'These account details were not stored. Ask the driver to add the method again.', 409)
    await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'PAYOUT_METHOD_READ', entityType: 'PayoutMethod', entityId: method.id } })
    reply.header('cache-control', 'no-store')
    return reply.send(response(request, { type: method.type, value }))
  })
  app.post('/api/admin/payout-methods/:id/:decision', async (request, reply) => {
    const auth = await requireRoles(request, MONEY_ROLES)
    const params = id.extend({ decision: z.enum(['verify', 'reject']) }).parse(request.params)
    const status = params.decision === 'verify' ? 'VERIFIED' : 'REJECTED'
    const result = await prisma.$transaction(async tx => {
      const method = await tx.payoutMethod.findUnique({ where: { id: params.id } })
      if (!method) throw notFound('Payout method not found')
      if (status === 'VERIFIED' && !openPayoutValue(method.secretRef)) throw new ApiError('PAYOUT_DATA_UNAVAILABLE', 'These account details were not stored, so they cannot be paid.', 409)
      const updated = await tx.payoutMethod.update({ where: { id: method.id }, data: { status, verified: status === 'VERIFIED', reviewedBy: auth.userId, reviewedAt: new Date() } })
      await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: `PAYOUT_METHOD_${status}`, entityType: 'PayoutMethod', entityId: method.id, before: { status: method.status }, after: { status } } })
      return { id: updated.id, status: updated.status }
    })
    return reply.send(response(request, result))
  })
  app.post('/api/admin/payouts/:id/transition', async (request, reply) => {
    const auth = await requireRoles(request, MONEY_ROLES)
    const input = z.object({ to: z.enum(PAYOUT_TARGETS), reference: z.string().max(120).optional(), reason }).parse(request.body ?? {})
    return reply.send(response(request, asJson(await prisma.$transaction(tx => movePayout(tx, id.parse(request.params).id, input, auth)))))
  })
  app.get('/api/admin/drivers/:driverId/reconciliation', async (request, reply) => {
    await requireRoles(request, MONEY_ROLES)
    const { driverId } = z.object({ driverId: z.string().uuid() }).parse(request.params)
    return reply.send(response(request, asJson(await prisma.$transaction(tx => reconcileDriver(tx, driverId), { isolationLevel: 'RepeatableRead' }))))
  })
}
