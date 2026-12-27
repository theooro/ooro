import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { prisma } from './prisma.js'
import { requireAuth, response, type AuthContext } from './http.js'
import { ApiError, forbidden } from './errors.js'
import { CONSENT_DOCUMENTS, CONSENT_LABELS, CONSENT_LOCALES, CONSENT_PURPOSES } from './domain/consent-documents.js'
import { endDriverShifts } from './assignments.js'
import { consentCollectable, consentHash, consentStates, lockDriver, missingConsents } from './domain/driver-consent.js'

const purpose = z.enum(CONSENT_PURPOSES)
const locale = z.enum(CONSENT_LOCALES)

function driverId(auth: AuthContext) {
  if (auth.role !== 'DRIVER' || !auth.driverId) throw forbidden('Driver account required')
  return auth.driverId
}

async function view(id: string, language: z.infer<typeof locale>) {
  const [states, blocking] = await Promise.all([consentStates(prisma, id), missingConsents(prisma, id)])
  return {
    locale: language,
    labels: CONSENT_LABELS[language],
    items: states.map(row => {
      const document = CONSENT_DOCUMENTS[row.purpose]
      return { ...row, version: document.version, draft: document.status === 'DRAFT', collectable: consentCollectable(row.purpose), blocksDuty: blocking.includes(row.purpose), ...document.text[language], contentHash: consentHash(row.purpose, language) }
    }),
  }
}

export function registerDriverConsent(app: FastifyInstance) {
  app.get('/api/driver/consent', async (request, reply) => {
    const id = driverId(await requireAuth(request))
    const query = z.object({ locale: locale.default('en') }).parse(request.query)
    return reply.send(response(request, await view(id, query.locale)))
  })

  app.get('/api/driver/consent/history', async (request, reply) => {
    const id = driverId(await requireAuth(request))
    const events = await prisma.driverConsentEvent.findMany({ where: { driverId: id }, orderBy: { sequence: 'desc' }, take: 200, select: { purpose: true, version: true, locale: true, contentHash: true, action: true, source: true, createdAt: true } })
    return reply.send(response(request, events))
  })

  // One purpose per request, so agreeing is always a separate, explicit act.
  app.post('/api/driver/consent', async (request, reply) => {
    const auth = await requireAuth(request)
    const id = driverId(auth)
    const input = z.object({ purpose, version: z.number().int(), locale, contentHash: z.string().length(64) }).strict().parse(request.body)
    if (!consentCollectable(input.purpose)) throw new ApiError('CONSENT_NOT_APPROVED', 'Consent cannot be collected until the wording is approved', 503)
    if (input.version !== CONSENT_DOCUMENTS[input.purpose].version || input.contentHash !== consentHash(input.purpose, input.locale)) throw new ApiError('CONSENT_VERSION_CHANGED', 'The wording has changed. Read it again.', 409)
    await prisma.$transaction(async tx => {
      await lockDriver(tx, id)
      const current = (await consentStates(tx, id)).find(row => row.purpose === input.purpose)!
      if (current.state === 'GRANTED') return
      const event = await tx.driverConsentEvent.create({ data: { driverId: id, ...input, action: 'GRANTED', source: 'DRIVER_APP' } })
      await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DRIVER_CONSENT_GRANTED', entityType: 'DriverConsentEvent', entityId: event.id, after: { purpose: input.purpose, version: input.version, locale: input.locale }, requestId: request.id } })
    })
    return reply.send(response(request, await view(id, input.locale)))
  })

  // Always allowed, including for wording that is not approved or out of date.
  app.post('/api/driver/consent/withdraw', async (request, reply) => {
    const auth = await requireAuth(request)
    const id = driverId(auth)
    const input = z.object({ purpose, locale: locale.default('en') }).strict().parse(request.body)
    await prisma.$transaction(async tx => {
      await lockDriver(tx, id)
      const latest = await tx.driverConsentEvent.findFirst({ where: { driverId: id, purpose: input.purpose }, orderBy: { sequence: 'desc' } })
      // Drivers tracked on the earlier permission records can withdraw too, without ever having agreed here.
      const legacy = await tx.driverPermissionGrant.updateMany({ where: { driverId: id, permission: input.purpose, granted: true, revokedAt: null }, data: { granted: false, revokedAt: new Date() } })
      if (latest?.action === 'GRANTED' || (latest?.action !== 'WITHDRAWN' && legacy.count)) {
        const agreed = latest ?? { version: CONSENT_DOCUMENTS[input.purpose].version, locale: input.locale, contentHash: consentHash(input.purpose, input.locale) }
        const event = await tx.driverConsentEvent.create({ data: { driverId: id, purpose: input.purpose, version: agreed.version, locale: agreed.locale, contentHash: agreed.contentHash, action: 'WITHDRAWN', source: 'DRIVER_APP' } })
        await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'DRIVER_CONSENT_WITHDRAWN', entityType: 'DriverConsentEvent', entityId: event.id, after: { purpose: input.purpose, version: agreed.version }, requestId: request.id } })
      }
      await tx.dutySession.updateMany({ where: { driverId: id, status: 'ACTIVE' }, data: { status: 'ENDED', endedAt: new Date(), endReason: 'CONSENT_WITHDRAWN' } })
      await endDriverShifts(tx, id, { userId: auth.userId, role: auth.role }, request.id)
    })
    return reply.send(response(request, await view(id, input.locale)))
  })
}
