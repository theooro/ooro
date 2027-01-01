import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from './prisma.js'
import { authenticateDisplay, requireAuth, requirePermission, response } from './http.js'
import { forbidden } from './errors.js'
import { assertLinkEnabled } from './domain/link-policy.js'
import { LINK_LIMITS } from './domain/link-protocol.js'
import { deliverLinkMessage, enrollLinkKey, issueCurrentDriverLinkGrant, issueCurrentScreenLinkGrants, issueLinkGrant, latestLinkLocation, linkKeyConfiguration, purgeExpiredLinkLocations, rateLimitLink, revokeLinkKey, validateActor, type LinkActor } from './link-runtime.js'

async function actor(request: FastifyRequest, type: 'DRIVER_PHONE' | 'SCREEN'): Promise<LinkActor> {
  assertLinkEnabled()
  let value: LinkActor
  if (type === 'DRIVER_PHONE') {
    const auth = await requireAuth(request)
    if (auth.role !== 'DRIVER' || !auth.driverId) throw forbidden('A driver account is required')
    const deviceBinding = z.string().min(8).max(160).parse(request.headers['x-ooro-installation-id'])
    value = { type, ownerId: auth.driverId, userId: auth.userId, deviceBinding }
  } else {
    const display = await authenticateDisplay(request)
    value = { type, ownerId: display.id, deviceBinding: display.deviceId }
  }
  await prisma.$transaction(tx => validateActor(tx, value))
  await rateLimitLink(value)
  return value
}

const page = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.uuid().optional() }).strict()
const safeGrant = { id: true, shiftId: true, driverId: true, displayId: true, expiresAt: true, revokedAt: true, createdAt: true, messageCount: true, byteCount: true } satisfies Prisma.LinkGrantSelect
const safeDelivery = { id: true, producerKeyId: true, eventId: true, status: true, code: true, receivedAt: true } satisfies Prisma.LinkDeliverySelect
async function diagnostics(query: z.infer<typeof page>, driverId?: string) {
  const where: Prisma.LinkDeliveryWhereInput = driverId ? { grant: { driverId } } : {}
  const active: Prisma.LinkGrantWhereInput = { ...(driverId ? { driverId } : {}), revokedAt: null, expiresAt: { gt: new Date() } }
  const [activeGrants, pending, accepted, rejected, grants, rows] = await Promise.all([
    prisma.linkGrant.count({ where: active }),
    prisma.linkDelivery.count({ where: { ...where, status: { in: ['PROCESSING', 'RETRY'] } } }),
    prisma.linkDelivery.count({ where: { ...where, status: 'ACCEPTED' } }),
    prisma.linkDelivery.count({ where: { ...where, status: 'REJECTED' } }),
    prisma.linkGrant.findMany({ where: active, select: safeGrant, orderBy: { createdAt: 'desc' }, take: query.limit }),
    prisma.linkDelivery.findMany({ where, select: safeDelivery, orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }], take: query.limit + 1, ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}) }),
  ])
  return { asOf: new Date(), enabled: true, totals: { activeGrants, pending, accepted, rejected }, grants, deliveries: rows.slice(0, query.limit), nextCursor: rows.length > query.limit ? rows[query.limit - 1]!.id : null }
}

export function registerLink(app: FastifyInstance) {
  for (const [prefix, type] of [['/api/driver/link', 'DRIVER_PHONE'], ['/api/device/link', 'SCREEN']] as const) {
    app.get(`${prefix}/config`, async request => {
      await actor(request, type)
      return response(request, await linkKeyConfiguration())
    })
    app.post(`${prefix}/keys`, { bodyLimit: 8192 }, async request => response(request, await enrollLinkKey(await actor(request, type), request.body)))
    app.post(`${prefix}/keys/:keyId/revoke`, async request => {
      const { keyId } = z.object({ keyId: z.uuid() }).parse(request.params)
      z.object({}).strict().parse(request.body ?? {})
      return response(request, await revokeLinkKey(await actor(request, type), keyId))
    })
    app.post(`${prefix}/grants`, async request => response(request, await issueLinkGrant(await actor(request, type), request.body)))
    if (type === 'DRIVER_PHONE') {
      app.post('/api/driver/link/grants/current', async request => {
        const who = await actor(request, type)
        const input = z.object({ keyId: z.uuid() }).strict().parse(request.body)
        return response(request, await issueCurrentDriverLinkGrant(who, input.keyId))
      })
    } else {
      app.post('/api/device/link/grants/current', async request => {
        const who = await actor(request, type)
        const input = z.object({ keyId: z.uuid() }).strict().parse(request.body)
        return response(request, await issueCurrentScreenLinkGrants(who, input.keyId))
      })
    }
    app.post(`${prefix}/messages`, { bodyLimit: LINK_LIMITS.maxEventBytes * LINK_LIMITS.maxBatch + 4096 }, async request => {
      const who = await actor(request, type)
      const input = z.object({ messages: z.array(z.string().min(1).max(LINK_LIMITS.maxEventBytes)).min(1).max(LINK_LIMITS.maxBatch) }).strict().parse(request.body)
      const results = []
      for (const message of input.messages) {
        try { results.push(await deliverLinkMessage(who, message)) }
        catch (error) {
          // Without an authenticated receipt this item remains at its origin; a peer ACK is insufficient.
          const value = error as { code?: unknown }
          results.push({ eventId: null, receipt: null, status: 'RETRY', code: typeof value.code === 'string' ? value.code.slice(0, 80) : 'LINK_UNAVAILABLE' })
        }
      }
      return response(request, { results })
    })
  }
  app.get('/api/driver/link/status', async request => {
    const who = await actor(request, 'DRIVER_PHONE')
    return response(request, await diagnostics(page.parse(request.query), who.ownerId))
  })
  app.get('/api/device/link/location', async request => {
    const who = await actor(request, 'SCREEN')
    return response(request, await latestLinkLocation(who))
  })
  app.get('/api/admin/link', async request => {
    assertLinkEnabled()
    const auth = await requirePermission(request, 'link:read')
    const result = await diagnostics(page.parse(request.query))
    await prisma.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'LINK_DIAGNOSTICS_VIEWED', entityType: 'LinkDiagnostics', entityId: 'link', after: { returned: result.deliveries.length }, requestId: request.id } })
    return response(request, result)
  })
}

export function startLinkWorkers(background: () => boolean, failed: (error: unknown) => void) {
  let busy = false
  const timer = setInterval(() => {
    if (!background() || busy) return
    busy = true
    void purgeExpiredLinkLocations().catch(failed).finally(() => { busy = false })
  }, 15_000)
  timer.unref()
  return () => clearInterval(timer)
}
