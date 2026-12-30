/** Finance's list of earnings to reconcile. Finance and Super Admin only; nothing here changes the ledger. */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { prisma } from './prisma.js'
import { requireRoles, response } from './http.js'
import { MONEY_ROLES } from './domain/money-workflow.js'
import { reviewFlag, scanEarnings } from './domain/earning-reconciliation.js'

const asJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item))
const query = z.object({ skip: z.coerce.number().int().min(0).default(0), status: z.enum(['OPEN', 'REVIEWED']).optional(), driverId: z.string().uuid().optional() })
const TAKE = 50

export function registerEarningReconciliationRoutes(app: FastifyInstance) {
  const base = '/api/admin/finance/reconciliation-flags'
  app.get(base, async (request, reply) => {
    await requireRoles(request, MONEY_ROLES)
    const { skip, status, driverId } = query.parse(request.query)
    const where = { ...(status ? { status } : {}), ...(driverId ? { driverId } : {}) }
    const [flags, total] = await Promise.all([
      prisma.earningReconciliationFlag.findMany({ where, orderBy: [{ detectedAt: 'desc' }, { id: 'asc' }], skip, take: TAKE, include: { earningEntry: { select: { type: true, status: true } } } }),
      prisma.earningReconciliationFlag.count({ where }),
    ])
    const drivers = new Map((await prisma.driver.findMany({ where: { id: { in: flags.map(flag => flag.driverId) } }, select: { id: true, user: { select: { name: true, phone: true } } } })).map(driver => [driver.id, driver.user.name || driver.user.phone]))
    const items = flags.map(({ earningEntry, ...flag }) => ({ ...flag, driverName: drivers.get(flag.driverId) || flag.driverId.slice(0, 8), type: earningEntry.type, currentStatus: earningEntry.status }))
    return reply.send(response(request, asJson({ items, total })))
  })
  app.post(`${base}/scan`, async (request, reply) => {
    const auth = await requireRoles(request, MONEY_ROLES)
    return reply.send(response(request, await scanEarnings(prisma, auth)))
  })
  app.post(`${base}/:id/review`, async (request, reply) => {
    const auth = await requireRoles(request, MONEY_ROLES)
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params)
    const { note } = z.object({ note: z.string().trim().min(3).max(500) }).parse(request.body ?? {})
    return reply.send(response(request, asJson(await prisma.$transaction(tx => reviewFlag(tx, id, note, auth)))))
  })
}
