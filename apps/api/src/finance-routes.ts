import { scanCancelledEarnings } from './domain/earning-reconciliation.js'
/**
 * The Finance workspace's API. Finance and Super Admin only; every change asks for a fresh
 * authenticator code. Nothing here moves money: it records what people did.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from './prisma.js'
import { requireOwner, requireRoles, response } from './http.js'
import { ApiError, notFound } from './errors.js'
import { MONEY_ROLES, RELEASING_PAYOUT_STATES } from './domain/money-workflow.js'
import { accrueDuty, accrueRide, addManualEarning, approveAssignment, approvePlan, createPlan, planRules, proposeAssignment } from './domain/compensation.js'
import { decidePayment, decideRefund, requestPayment, requestRefund } from './domain/refunds.js'
import { CampaignPaymentError, campaignAccount, setAgreedAmount } from './domain/campaign-payment.js'

const paymentError = (error: unknown) => !(error instanceof CampaignPaymentError) ? error : new ApiError(error.code, error.message, error.code === 'FORBIDDEN' ? 403 : error.code === 'NOT_FOUND' ? 404 : ['INVALID_PAYMENT', 'OVERPAYMENT', 'REFUND_TOO_LARGE'].includes(error.code) ? 422 : 409)
const asJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item))
const uuid = z.string().uuid()
const page = z.object({ skip: z.coerce.number().int().min(0).default(0), search: z.string().trim().max(120).optional(), status: z.string().max(30).optional(), driverId: uuid.optional(), campaignId: uuid.optional() })
const TAKE = 50
const rupees = z.string().regex(/^\d{1,7}(\.\d{1,2})?$/)
const paiseOf = (value: string) => { const [whole, part = ''] = value.split('.'); return Number(whole) * 100 + Number(part.padEnd(2, '0')) }

/** Money and audit actions shown in the financial history. */
const FINANCE_ENTITIES = ['EarningEntry', 'Payout', 'PayoutMethod', 'CompensationPlan', 'DriverCompensation', 'RefundRequest', 'PaymentRequest']
const financeHistory: Prisma.AuditLogWhereInput = { OR: [{ entityType: { in: FINANCE_ENTITIES } }, { action: { startsWith: 'CAMPAIGN_PAYMENT' } }, { action: { startsWith: 'CAMPAIGN_REFUND' } }, { action: { startsWith: 'CAMPAIGN_AMOUNT' } }, { action: { startsWith: 'PAYOUT' } }, { action: { startsWith: 'COMPENSATION' } }] }

async function names(driverIds: string[]) {
  const drivers = await prisma.driver.findMany({ where: { id: { in: [...new Set(driverIds)] } }, select: { id: true, user: { select: { name: true, phone: true } } } })
  return new Map(drivers.map(driver => [driver.id, driver.user.name || driver.user.phone || driver.id.slice(0, 8)]))
}
const named = async <T extends { driverId: string }>(items: T[]) => { const byId = await names(items.map(item => item.driverId)); return items.map(item => ({ ...item, driverName: byId.get(item.driverId) ?? item.driverId.slice(0, 8) })) }

export function registerFinanceRoutes(app: FastifyInstance) {
  const reader = (request: FastifyRequest) => requireRoles(request, MONEY_ROLES)
  const base = '/api/admin/finance'

  app.get(`${base}/summary`, async (request, reply) => {
    await reader(request)
    const [earnings, payouts, methods, billing] = await Promise.all([
      prisma.earningEntry.groupBy({ by: ['status'], _sum: { amountMinor: true } }),
      prisma.payout.groupBy({ by: ['status'], _sum: { amountMinor: true }, _count: { _all: true } }),
      prisma.payoutMethod.count({ where: { status: 'PENDING' } }),
      prisma.$queryRaw<Array<{ outstanding: bigint; collected: bigint; refunded: bigint }>>`
        SELECT coalesce(sum(greatest(c."agreedAmountPaise" - coalesce(l.paid, 0) + coalesce(l.refunded, 0), 0)) FILTER (WHERE c."commercialFundingStatus" = 'UNFUNDED' AND c.status NOT IN ('ARCHIVED', 'CANCELLED', 'REJECTED')), 0)::bigint AS outstanding,
          coalesce(sum(l.paid), 0)::bigint AS collected, coalesce(sum(l.refunded), 0)::bigint AS refunded
        FROM "Campaign" c LEFT JOIN (SELECT "campaignId", sum("amountPaise") FILTER (WHERE type = 'PAYMENT') AS paid, -sum("amountPaise") FILTER (WHERE type = 'REFUND') AS refunded FROM "CampaignLedgerEntry" GROUP BY 1) l ON l."campaignId" = c.id`,
    ])
    const byStatus = Object.fromEntries(earnings.map(row => [row.status, row._sum.amountMinor ?? 0n]))
    const committed = payouts.filter(row => !RELEASING_PAYOUT_STATES.includes(row.status)).reduce((sum, row) => sum + (row._sum.amountMinor ?? 0n), 0n)
    return reply.send(response(request, asJson({
      earnings: byStatus, total: Object.entries(byStatus).reduce((sum, [status, amount]) => status === 'REVERSED' ? sum : sum + (amount as bigint), 0n),
      available: ((byStatus.AVAILABLE as bigint | undefined) ?? 0n) - committed,
      payouts: payouts.map(row => ({ status: row.status, count: row._count._all, amountMinor: row._sum.amountMinor ?? 0n })),
      payoutMethodsPending: methods, advertisers: billing[0],
    })))
  })

  app.get(`${base}/reconciliation-flags`, async (request, reply) => {
    await reader(request)
    const query = page.parse(request.query)
    const where: Prisma.AuditLogWhereInput = { action: 'EARNING_RECONCILIATION_REQUIRED', entityType: 'EarningEntry' }
    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: query.skip, take: TAKE,
        select: { id: true, entityId: true, before: true, after: true, createdAt: true } }),
      prisma.auditLog.count({ where }),
    ])
    const originals = await prisma.earningEntry.findMany({ where: { id: { in: items.map(item => item.entityId) } }, select: { id: true, driverId: true, rideId: true, type: true, amountMinor: true, status: true } })
    return reply.send(response(request, asJson({ items: items.map(item => ({ ...item, earning: originals.find(entry => entry.id === item.entityId) ?? null })), total })))
  })

  app.post(`${base}/reconciliation-flags/scan`, async (request, reply) => {
    const auth = await reader(request)
    const { driverId, cursor } = z.object({ driverId: uuid, cursor: uuid.optional() }).strict().parse(request.body)
    return reply.send(response(request, await prisma.$transaction(tx => scanCancelledEarnings(tx, driverId, auth, cursor))))
  })

  app.get(`${base}/earnings`, async (request, reply) => {
    await reader(request)
    const query = page.parse(request.query)
    const where = { ...(query.status ? { status: query.status } : {}), ...(query.driverId ? { driverId: query.driverId } : {}) }
    const [items, total] = await Promise.all([prisma.earningEntry.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: query.skip, take: TAKE }), prisma.earningEntry.count({ where })])
    return reply.send(response(request, asJson({ items: await named(items), total })))
  })

  app.get(`${base}/payouts`, async (request, reply) => {
    await reader(request)
    const query = page.parse(request.query)
    const where = { ...(query.status ? { status: query.status } : {}), ...(query.driverId ? { driverId: query.driverId } : {}) }
    const [items, total] = await Promise.all([prisma.payout.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: query.skip, take: TAKE }), prisma.payout.count({ where })])
    const methods = new Map((await prisma.payoutMethod.findMany({ where: { id: { in: items.flatMap(item => item.payoutMethodId ? [item.payoutMethodId] : []) } }, select: { id: true, type: true, maskedValue: true } })).map(method => [method.id, method]))
    return reply.send(response(request, asJson({ items: (await named(items)).map(item => ({ ...item, method: item.payoutMethodId ? methods.get(item.payoutMethodId) ?? null : null })), total })))
  })

  app.get(`${base}/payout-methods`, async (request, reply) => {
    await reader(request)
    const items = await prisma.payoutMethod.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 200, select: { id: true, driverId: true, type: true, maskedValue: true, status: true, createdAt: true } })
    return reply.send(response(request, { items: await named(items), total: items.length }))
  })

  app.get(`${base}/drivers`, async (request, reply) => {
    await reader(request)
    const { search } = page.parse(request.query)
    const contains = { contains: search ?? '', mode: 'insensitive' as const }
    const drivers = await prisma.driver.findMany({ where: search ? { user: { OR: [{ name: contains }, { phone: contains }] } } : {}, orderBy: { id: 'asc' }, take: 20, select: { id: true, user: { select: { name: true, phone: true } } } })
    const assignments = await prisma.driverCompensation.findMany({ where: { driverId: { in: drivers.map(driver => driver.id) }, effectiveUntil: null, approvedAt: { not: null } } })
    const plans = new Map((await prisma.compensationPlan.findMany({ where: { id: { in: assignments.map(item => item.planId) } }, select: { id: true, name: true } })).map(plan => [plan.id, plan.name]))
    return reply.send(response(request, { items: drivers.map(driver => ({ id: driver.id, name: driver.user.name, phone: driver.user.phone, plan: plans.get(assignments.find(item => item.driverId === driver.id)?.planId ?? '') ?? null })) }))
  })

  app.get(`${base}/compensation/plans`, async (request, reply) => {
    await reader(request)
    return reply.send(response(request, { items: await prisma.compensationPlan.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }) }))
  })
  app.post(`${base}/compensation/plans`, async (request, reply) => {
    const auth = await reader(request)
    const input = z.object({ name: z.string().trim().min(3).max(80), rules: planRules }).strict().parse(request.body)
    return reply.send(response(request, await prisma.$transaction(tx => createPlan(tx, input, auth))))
  })
  app.post(`${base}/compensation/plans/:id/approve`, async (request, reply) => {
    const auth = await requireOwner(request)
    const { id } = z.object({ id: uuid }).parse(request.params)
    return reply.send(response(request, await prisma.$transaction(tx => approvePlan(tx, id, auth))))
  })
  app.get(`${base}/compensation/assignments`, async (request, reply) => {
    await reader(request)
    const items = await prisma.driverCompensation.findMany({ where: { approvedAt: null }, orderBy: { createdAt: 'asc' }, take: 200 })
    const plans = new Map((await prisma.compensationPlan.findMany({ where: { id: { in: items.map(item => item.planId) } }, select: { id: true, name: true } })).map(plan => [plan.id, plan.name]))
    return reply.send(response(request, { items: (await named(items)).map(item => ({ ...item, planName: plans.get(item.planId) ?? item.planId })), total: items.length }))
  })
  app.post(`${base}/compensation/assignments`, async (request, reply) => {
    const auth = await reader(request)
    const input = z.object({ planId: uuid, driverId: uuid, effectiveFrom: z.string().datetime() }).strict().parse(request.body)
    return reply.send(response(request, await prisma.$transaction(tx => proposeAssignment(tx, { ...input, effectiveFrom: new Date(input.effectiveFrom) }, auth))))
  })
  app.post(`${base}/compensation/assignments/:id/approve`, async (request, reply) => {
    const auth = await requireOwner(request)
    const { id } = z.object({ id: uuid }).parse(request.params)
    return reply.send(response(request, await prisma.$transaction(tx => approveAssignment(tx, id, auth))))
  })

  // Work that finished before a plan was assigned, or whose accrual was missed. Safe to repeat.
  app.post(`${base}/accrue`, async (request, reply) => {
    await reader(request)
    const { driverId } = z.object({ driverId: uuid }).strict().parse(request.body)
    const since = new Date(Date.now() - 90 * 86_400_000)
    const [rides, sessions] = await Promise.all([
      prisma.ride.findMany({ where: { driverId, state: 'COMPLETED', completedAt: { gte: since } }, select: { id: true }, orderBy: { completedAt: 'asc' }, take: 2000 }),
      prisma.dutySession.findMany({ where: { driverId, endedAt: { gte: since } }, select: { id: true }, orderBy: { startedAt: 'asc' }, take: 1000 }),
    ])
    for (const ride of rides) await prisma.$transaction(tx => accrueRide(tx, ride.id))
    for (const session of sessions) await prisma.$transaction(tx => accrueDuty(tx, session.id))
    return reply.send(response(request, { rides: rides.length, dutySessions: sessions.length }))
  })

  app.post(`${base}/earnings`, async (request, reply) => {
    const auth = await reader(request)
    const input = z.object({ driverId: uuid, type: z.enum(['BONUS', 'ADJUSTMENT']), amountRupees: rupees.or(z.string().regex(/^-\d{1,7}(\.\d{1,2})?$/)), reason: z.string().trim().min(3).max(500), reference: z.string().trim().min(3).max(120) }).strict().parse(request.body)
    const negative = input.amountRupees.startsWith('-')
    const amountPaise = (negative ? -1 : 1) * paiseOf(input.amountRupees.replace('-', ''))
    if (!amountPaise || (negative && input.type !== 'ADJUSTMENT')) throw new ApiError('INVALID_AMOUNT', 'Only an adjustment may be negative, and no entry may be zero', 422)
    const entry = await prisma.$transaction(tx => addManualEarning(tx, { driverId: input.driverId, type: input.type, amountPaise, reason: input.reason, reference: input.reference }, auth))
    return reply.send(response(request, asJson(entry)))
  })

  app.get(`${base}/campaigns`, async (request, reply) => {
    await reader(request)
    const query = page.parse(request.query)
    const where: Prisma.CampaignWhereInput = {
      OR: [{ agreedAmountPaise: { not: null } }, { commercialFundingStatus: { in: ['PAID', 'REFUNDED'] } }, { commercialFundingStatus: 'UNFUNDED', OR: [{ userId: { not: null } }, { ownerEmail: { not: null } }] }],
      ...(query.search ? { name: { contains: query.search, mode: 'insensitive' } } : {}),
    }
    const [campaigns, total] = await Promise.all([prisma.campaign.findMany({ where, select: { id: true, name: true, status: true }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: query.skip, take: TAKE }), prisma.campaign.count({ where })])
    const items = await Promise.all(campaigns.map(async campaign => ({ ...campaign, ...await campaignAccount(prisma, campaign.id) })))
    return reply.send(response(request, asJson({ items, total, refundsEnabled: process.env.OORO_CAMPAIGN_REFUNDS_ENABLED === 'true' })))
  })

  // Installments and refunds, newest first.
  app.get(`${base}/ledger`, async (request, reply) => {
    await reader(request)
    const query = page.parse(request.query)
    const where = { ...(query.campaignId ? { campaignId: query.campaignId } : {}), ...(query.status ? { type: query.status } : {}) }
    const [items, total] = await Promise.all([prisma.campaignLedgerEntry.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: query.skip, take: TAKE }), prisma.campaignLedgerEntry.count({ where })])
    const campaigns = new Map((await prisma.campaign.findMany({ where: { id: { in: items.map(item => item.campaignId) } }, select: { id: true, name: true } })).map(item => [item.id, item.name]))
    return reply.send(response(request, asJson({ items: items.map(item => ({ ...item, campaignName: campaigns.get(item.campaignId) ?? item.campaignId })), total })))
  })

  app.post(`${base}/campaigns/:campaignId/payment`, async (request, reply) => {
    const auth = await reader(request)
    const { campaignId } = z.object({ campaignId: uuid }).parse(request.params)
    const input = z.object({ reference: z.string().trim().min(1).max(120), amountRupees: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/), note: z.string().trim().max(500).optional(), action: z.enum(['PAYMENT', 'REFUND', 'AGREE']).default('PAYMENT'), override: z.boolean().optional() }).strict().parse(request.body)
    if (!await prisma.campaign.findUnique({ where: { id: campaignId }, select: { id: true } })) throw notFound('Campaign not found')
    const entry = { campaignId, reference: input.reference, amountPaise: paiseOf(input.amountRupees), note: input.note, actorId: auth.userId, actorRole: auth.role }
    try {
      const result = await prisma.$transaction(async tx => input.action === 'AGREE' ? setAgreedAmount(tx, entry) : input.action === 'REFUND' ? requestRefund(tx, entry, auth) : requestPayment(tx, { ...entry, override: input.override }, auth))
      return reply.send(response(request, asJson({ ...await campaignAccount(prisma, campaignId), ...result })))
    } catch (error) { throw paymentError(error) }
  })

  app.get(`${base}/payments`, async (request, reply) => {
    await reader(request)
    const items = await prisma.paymentRequest.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 200 })
    const campaigns = new Map((await prisma.campaign.findMany({ where: { id: { in: items.map(item => item.campaignId) } }, select: { id: true, name: true } })).map(item => [item.id, item.name]))
    return reply.send(response(request, asJson({ items: items.map(item => ({ ...item, campaignName: campaigns.get(item.campaignId) ?? item.campaignId })), total: items.length })))
  })
  app.post(`${base}/payments/:id/:decision`, async (request, reply) => {
    const auth = await reader(request)
    const { id, decision } = z.object({ id: uuid, decision: z.enum(['confirm', 'reject']) }).parse(request.params)
    try { return reply.send(response(request, asJson(await prisma.$transaction(tx => decidePayment(tx, id, decision === 'confirm', auth))))) }
    catch (error) { throw paymentError(error) }
  })

  app.get(`${base}/refunds`, async (request, reply) => {
    await reader(request)
    const items = await prisma.refundRequest.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 200 })
    const campaigns = new Map((await prisma.campaign.findMany({ where: { id: { in: items.map(item => item.campaignId) } }, select: { id: true, name: true } })).map(item => [item.id, item.name]))
    return reply.send(response(request, asJson({ items: items.map(item => ({ ...item, campaignName: campaigns.get(item.campaignId) ?? item.campaignId })), total: items.length })))
  })
  app.post(`${base}/refunds/:id/:decision`, async (request, reply) => {
    const auth = await reader(request)
    const { id, decision } = z.object({ id: uuid, decision: z.enum(['approve', 'reject']) }).parse(request.params)
    try { return reply.send(response(request, asJson(await prisma.$transaction(tx => decideRefund(tx, id, decision === 'approve', auth))))) }
    catch (error) { throw paymentError(error) }
  })

  app.get(`${base}/history`, async (request, reply) => {
    await reader(request)
    const query = page.parse(request.query)
    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({ where: financeHistory, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: query.skip, take: TAKE, select: { id: true, action: true, entityType: true, entityId: true, actorRole: true, after: true, createdAt: true, actor: { select: { name: true, email: true } } } }),
      prisma.auditLog.count({ where: financeHistory }),
    ])
    return reply.send(response(request, { items: items.map(({ actor, ...item }) => ({ ...item, actor: actor?.name ?? actor?.email ?? item.actorRole })), total }))
  })
}
