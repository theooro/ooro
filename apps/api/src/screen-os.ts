import { MAX_WIDGET_COHORT, publishScreenWidgets } from './domain/screen-widget-publishing.js'
import { buildDisplayManifest } from './domain/campaign-eligibility.js'
import { asDeviceOsJson } from './domain/deviceos-http.js'
import { screenCapabilityProfile } from './domain/screen-capabilities.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from './prisma.js'
import { config } from './config.js'
import { authenticateDisplay, requirePermission, requireRoles, response } from './http.js'
import { ApiError, forbidden, notFound } from './errors.js'
import { issueTechnicianGrant, openTechnicianSecret, resolveScreenWidgets, screenUpdateControlsSchema, screenWidgetsSchema, sealTechnicianSecret, technicianCode, widgetSourceSchema } from './domain/screen-os.js'

function body<T>(request: FastifyRequest, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(request.body)
  if (!parsed.success) throw new ApiError('VALIDATION_ERROR', parsed.error.issues.map(issue => issue.message).join('; '), 422)
  return parsed.data
}
function displayIdOf(request: FastifyRequest) {
  const parsed = z.string().uuid().safeParse((request.params as { displayId: string }).displayId)
  if (!parsed.success) throw new ApiError('VALIDATION_ERROR', 'A valid screen ID is required', 422)
  return parsed.data
}
async function lockScreen(tx: Prisma.TransactionClient, displayId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Display" WHERE id = ${displayId}::uuid AND state <> 'DELETED' FOR UPDATE`
  if (!rows.length) throw notFound('Screen not found')
}
async function notify(tx: Prisma.TransactionClient, displayId: string) {
  await tx.displayCommand.create({ data: { displayId, commandType: 'SYNC_MANIFEST', payload: { reason: 'SCREEN_OS_CONFIGURATION_CHANGED' }, expiresAt: null } })
}
export async function technicianManifestAccess(displayId: string) {
  const row = await prisma.screenOsConfiguration.findUnique({ where: { displayId } })
  if (!row?.technicianSecretCiphertext) return { secret: '', recovery: [] as string[] }
  try {
    return { secret: openTechnicianSecret(row.technicianSecretCiphertext, config.documentStorageKey, displayId).toString('base64'), recovery: row.technicianRecovery }
  } catch { return { secret: '', recovery: [] as string[] } }
}
export function registerScreenOs(app: FastifyInstance) {
  app.get('/api/admin/displays/widget-cohorts', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    await requirePermission(request, 'device:read')
    return response(request, await prisma.screenGroup.findMany({ select: { id: true, name: true, _count: { select: { members: true } } }, orderBy: { name: 'asc' } }))
  })
  app.get('/api/admin/displays/widget-cohorts/:groupId', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    await requirePermission(request, 'device:read')
    const groupId = z.string().uuid().safeParse((request.params as { groupId: string }).groupId)
    if (!groupId.success) throw new ApiError('VALIDATION_ERROR', 'A valid group ID is required', 422)
    const group = await prisma.screenGroup.findUnique({ where: { id: groupId.data }, include: { members: { take: MAX_WIDGET_COHORT + 1, orderBy: { displayId: 'asc' }, select: { display: { select: { id: true, name: true, state: true, screenOsConfiguration: { select: { revision: true } } } } } } } })
    if (!group) throw notFound('Screen group not found')
    if (group.members.length > MAX_WIDGET_COHORT) throw new ApiError('WIDGET_COHORT_TOO_LARGE', 'Publish to groups with at most 200 screens', 422)
    return response(request, { id: group.id, name: group.name, targets: group.members.map(({ display }) => ({ displayId: display.id, name: display.name, state: display.state, revision: display.screenOsConfiguration?.revision ?? 0 })) })
  })
  app.put('/api/admin/displays/widget-cohorts/:groupId/widgets', async request => {
    const auth = await requirePermission(request, 'device:write')
    const groupId = z.string().uuid().safeParse((request.params as { groupId: string }).groupId)
    if (!groupId.success) throw new ApiError('VALIDATION_ERROR', 'A valid group ID is required', 422)
    const input = body(request, z.object({ widgets: screenWidgetsSchema, targets: z.array(z.object({ displayId: z.string().uuid(), revision: z.number().int().nonnegative() }).strict()).min(1).max(MAX_WIDGET_COHORT) }).strict())
    const result = await prisma.$transaction(async tx => {
      // Parent FOR UPDATE blocks membership inserts through their foreign key;
      // member locks also prevent removals until the reviewed publication commits.
      const [group] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "ScreenGroup" WHERE id = ${groupId.data}::uuid FOR UPDATE`
      if (!group) throw notFound('Screen group not found')
      const members = await tx.$queryRaw<Array<{ displayId: string }>>`SELECT "displayId" FROM "ScreenGroupMember" WHERE "groupId" = ${groupId.data}::uuid ORDER BY "displayId" LIMIT ${MAX_WIDGET_COHORT + 1} FOR UPDATE`
      const selection = (ids: string[]) => [...new Set(ids)].sort().join(',')
      if (selection(members.map(member => member.displayId)) !== selection(input.targets.map(target => target.displayId))) throw new ApiError('WIDGET_COHORT_CHANGED', 'Group membership changed; review its targets again. Nothing was published.', 409)
      return publishScreenWidgets(tx, { ...input, groupId: groupId.data, actor: auth, requestId: request.id })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 }).catch(error => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ApiError('SCREEN_CONFIGURATION_CHANGED', 'The group changed concurrently; reload before publishing', 409)
      throw error
    })
    return response(request, result)
  })
  app.get('/api/admin/widget-sources', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    await requirePermission(request, 'device:read')
    return response(request, await prisma.widgetSource.findMany({ orderBy: { name: 'asc' } }))
  })
  app.post('/api/admin/widget-sources', async request => {
    const auth = await requireRoles(request, ['SUPER_ADMIN'])
    const input = body(request, widgetSourceSchema)
    const row = await prisma.$transaction(async tx => {
      const row = await tx.widgetSource.create({ data: { ...input, approvedBy: auth.userId } })
      await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'WIDGET_SOURCE_APPROVED', entityType: 'WidgetSource', entityId: row.id, after: input, requestId: request.id } })
      return row
    })
    return response(request, row)
  })
  app.post('/api/admin/widget-sources/:sourceId/revoke', async request => {
    const auth = await requireRoles(request, ['SUPER_ADMIN'])
    const id = z.string().uuid().safeParse((request.params as { sourceId: string }).sourceId)
    if (!id.success) throw new ApiError('VALIDATION_ERROR', 'A valid source ID is required', 422)
    const row = await prisma.$transaction(async tx => {
      const row = await tx.widgetSource.findUnique({ where: { id: id.data } }); if (!row) throw notFound('Source not found')
      await tx.widgetSource.update({ where: { id: row.id }, data: { revokedAt: new Date() } })
      await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'WIDGET_SOURCE_REVOKED', entityType: 'WidgetSource', entityId: row.id, requestId: request.id } })
      return { id: row.id, revoked: true }
    })
    return response(request, row)
  })
  app.get('/api/admin/displays/:displayId/screen-os', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    await requirePermission(request, 'device:read')
    const displayId = displayIdOf(request)
    const display = await prisma.display.findUnique({ where: { id: displayId }, select: { id: true, deviceOsDevice: { select: { capabilities: true, lastSeenAt: true } } } })
    if (!display) throw notFound('Screen not found')
    const row = await prisma.screenOsConfiguration.findUnique({ where: { displayId } })
    const sources = await prisma.widgetSource.findMany()
    const { manifest } = await buildDisplayManifest(displayId, new Date(), { createTrackingLinks: false })
    const layout = typeof manifest.layout === 'string' ? manifest.layout : manifest.layout.type
    const widgetPlacement = { layout, hasNavigationSlot: ['FOUR_ZONE', 'AD_NAV_OFFER', 'SPLIT_50_25_25'].includes(layout) && !manifest.layoutStudioContract, deviceVisibility: 'UNVERIFIED' }
    return response(request, { displayId, widgetPlacement, revision: row?.revision ?? 0, widgets: row?.widgets ?? [], deliveredWidgets: resolveScreenWidgets(row?.widgets, sources, new Date()), technicianEnabled: Boolean(row?.technicianSecretCiphertext), technicianUserIds: row?.technicianUserIds ?? [], recoveryCodesRemaining: row?.technicianRecovery.length ?? 0, updatesPaused: row?.updatesPaused ?? false, maintenanceWindowStart: row?.maintenanceWindowStart ?? null, maintenanceWindowEnd: row?.maintenanceWindowEnd ?? null, capabilityProfile: screenCapabilityProfile(display.deviceOsDevice?.capabilities, display.deviceOsDevice?.lastSeenAt), reportedCapabilities: display.deviceOsDevice?.capabilities ?? null, capabilitiesReportedAt: display.deviceOsDevice?.lastSeenAt ?? null })
  })
  app.get('/api/admin/displays/:displayId/screen-os/health', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    await requirePermission(request, 'device:read')
    const displayId = displayIdOf(request)
    const since = new Date(Date.now() - 86400_000)
    const display = await prisma.display.findUnique({ where: { id: displayId }, select: { lastHeartbeatAt: true, currentPlaybackState: true, heartbeats: { orderBy: { receivedAt: 'desc' }, take: 1 }, deviceOsDevice: { select: { id: true, lastSeenAt: true, capabilities: true, deploymentTargets: { select: { id: true, state: true, lastErrorCode: true, lastErrorMessage: true, completedAt: true } } } } } })
    if (!display) throw notFound('Screen not found')
    const proofGroups = await prisma.proofOfPlay.groupBy({ by: ['status', 'invalidReason'], where: { displayId, playbackStartedAt: { gte: since } }, _count: { _all: true } })
    return response(request, asDeviceOsJson({ ...display, proofWindow: '24h', proofGroups, interruptedProofs: proofGroups.filter(row => ['UNKNOWN_POWER_LOSS', 'UNKNOWN_PROCESS_DEATH'].includes(row.invalidReason ?? '')).reduce((count, row) => count + row._count._all, 0), playbackFailures: proofGroups.filter(row => row.status === 'FAILED' && !['UNKNOWN_POWER_LOSS', 'UNKNOWN_PROCESS_DEATH'].includes(row.invalidReason ?? '')).reduce((count, row) => count + row._count._all, 0) }))
  })
  app.put('/api/admin/displays/:displayId/screen-os/widgets', async request => {
    const auth = await requirePermission(request, 'device:write')
    const displayId = displayIdOf(request)
    const input = body(request, z.object({ revision: z.number().int().nonnegative(), widgets: screenWidgetsSchema }).strict())
    await prisma.$transaction(tx => publishScreenWidgets(tx, { targets: [{ displayId, revision: input.revision }], widgets: input.widgets, actor: auth, requestId: request.id }))
    return response(request, { saved: true, revision: input.revision + 1 })
  })
  app.post('/api/admin/displays/:displayId/screen-os/technician', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const auth = await requireRoles(request, ['SUPER_ADMIN', 'ADMIN'])
    const displayId = displayIdOf(request)
    const input = body(request, z.object({ enabled: z.boolean(), technicianUserIds: z.array(z.string().uuid()).max(100) }).strict())
    const grant = input.enabled ? issueTechnicianGrant() : null
    await prisma.$transaction(async tx => {
      await lockScreen(tx, displayId)
      const users = await tx.user.count({ where: { id: { in: [...new Set(input.technicianUserIds)] }, role: { in: ['SUPER_ADMIN', 'ADMIN', 'OPERATIONS'] }, accountStatus: 'ACTIVE' } })
      if (users !== new Set(input.technicianUserIds).size) throw new ApiError('TECHNICIAN_NOT_AUTHORIZED', 'Select active administrators or operations technicians', 422)
      const data = { technicianSecretCiphertext: grant ? sealTechnicianSecret(grant.secret, config.documentStorageKey, displayId) : null, technicianRecovery: grant?.recovery ?? [], technicianUserIds: input.enabled ? [...new Set(input.technicianUserIds)] : [] }
      await tx.screenOsConfiguration.upsert({ where: { displayId }, create: { displayId, ...data, revision: 1 }, update: { ...data, revision: { increment: 1 } } })
      await notify(tx, displayId)
      await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: grant ? 'SCREEN_TECHNICIAN_PROVISIONED' : 'SCREEN_TECHNICIAN_REVOKED', entityType: 'Display', entityId: displayId, after: { technicianUserIds: data.technicianUserIds, recoveryCount: data.technicianRecovery.length }, requestId: request.id } })
    })
    return response(request, { enabled: Boolean(grant), recoveryCodes: grant?.codes ?? [], delivery: 'NEXT_AUTHENTICATED_MANIFEST' })
  })
  // POST ensures fresh MFA for code views, and keeps codes out of URLs and browser caches.
  app.post('/api/admin/displays/:displayId/screen-os/technician/code', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const auth = await requireRoles(request, ['SUPER_ADMIN', 'ADMIN', 'OPERATIONS'])
    const displayId = displayIdOf(request)
    const result = await prisma.$transaction(async tx => {
      await lockScreen(tx, displayId)
      const row = await tx.screenOsConfiguration.findUnique({ where: { displayId } })
      if (!row?.technicianSecretCiphertext) throw notFound('Technician access is not provisioned')
      if (auth.role !== 'SUPER_ADMIN' && !row.technicianUserIds.includes(auth.userId)) throw forbidden('You are not authorized for this screen')
      const now = new Date()
      const code = technicianCode(openTechnicianSecret(row.technicianSecretCiphertext, config.documentStorageKey, displayId), Math.floor(now.getTime() / 1000))
      await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'SCREEN_TECHNICIAN_CODE_VIEWED', entityType: 'Display', entityId: displayId, requestId: request.id } })
      return { code, validUntil: new Date((Math.floor(now.getTime() / 600_000) + 1) * 600_000), displayId }
    })
    return response(request, result)
  })
  app.put('/api/admin/displays/:displayId/screen-os/update-controls', async request => {
    const auth = await requireRoles(request, ['SUPER_ADMIN'])
    const displayId = displayIdOf(request)
    const input = body(request, screenUpdateControlsSchema)
    await prisma.$transaction(async tx => {
      await lockScreen(tx, displayId)
      const data = { updatesPaused: input.updatesPaused, maintenanceWindowStart: input.maintenanceWindowStart ? new Date(input.maintenanceWindowStart) : null, maintenanceWindowEnd: input.maintenanceWindowEnd ? new Date(input.maintenanceWindowEnd) : null }
      await tx.screenOsConfiguration.upsert({ where: { displayId }, create: { displayId, ...data, revision: 1 }, update: { ...data, revision: { increment: 1 } } })
      await tx.auditLog.create({ data: { actorId: auth.userId, actorRole: auth.role, action: 'SCREEN_UPDATE_CONTROLS_CHANGED', entityType: 'Display', entityId: displayId, after: input, requestId: request.id } })
    })
    return response(request, { saved: true })
  })
  // Future APKs can reconcile their local single-use recovery journal. Never accept raw codes.
  app.post('/api/device/technician-audit', async request => {
    const display = await authenticateDisplay(request)
    const input = body(request, z.object({ eventId: z.string().uuid(), outcome: z.enum(['GRANTED', 'REFUSED', 'LOCKED']), occurredAt: z.iso.datetime({ offset: true }), usedRecoveryEntry: z.string().max(160).optional() }).strict())
    await prisma.$transaction(async tx => {
      await lockScreen(tx, display.id)
      const id = `technician-audit:${display.id}:${input.eventId}`
      if (await tx.idempotencyKey.findUnique({ where: { key: id } })) return
      const row = await tx.screenOsConfiguration.findUnique({ where: { displayId: display.id } })
      if (input.usedRecoveryEntry && input.outcome === 'GRANTED' && row?.technicianRecovery.includes(input.usedRecoveryEntry)) {
        await tx.screenOsConfiguration.update({ where: { displayId: display.id }, data: { technicianRecovery: row.technicianRecovery.filter(entry => entry !== input.usedRecoveryEntry), revision: { increment: 1 } } })
      }
      await tx.auditLog.create({ data: { actorRole: 'SCREEN_PLAYER', action: 'SCREEN_TECHNICIAN_DEVICE_EVENT', entityType: 'Display', entityId: display.id, after: { eventId: input.eventId, outcome: input.outcome, occurredAt: input.occurredAt, recoveryUsed: Boolean(input.usedRecoveryEntry) }, requestId: request.id } })
      await tx.idempotencyKey.create({ data: { key: id, scope: 'SCREEN_TECHNICIAN_AUDIT', response: { accepted: true }, expiresAt: new Date(Date.now() + 30 * 86400_000) } })
    })
    return response(request, { accepted: true })
  })
}
