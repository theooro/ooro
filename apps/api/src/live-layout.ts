import type { FastifyInstance } from 'fastify'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from './prisma.js'
import { ApiError } from './errors.js'
import { authenticateDisplay, requirePermission, requireRoles, response } from './http.js'
import { standardLayoutDelivery } from './domain/layout-delivery.js'
export { standardLayoutDelivery } from './domain/layout-delivery.js'

export const liveLayoutEnabled = () => process.env.OORO_LIVE_LAYOUTS_ENABLED === 'true'
export async function recordIssuedLayout(displayId: string, assignmentId: string, version: number) {
  await prisma.$transaction(async tx => {
    const current = await tx.layoutAssignment.findFirst({ where: { id: assignmentId, displayId, state: 'ACTIVE', revokedAt: null } })
    if (!current) return
    const previous = current.compatibility as Prisma.JsonObject & { issuedManifestVersions?: number[] }
    const versions: number[] = previous.issuedManifestVersions ?? []
    if (versions.includes(version)) return
    await tx.layoutAssignment.update({ where: { id: current.id }, data: { compatibility: { ...previous, issuedManifestVersions: [...versions, version].slice(-8) } } })
  }, { isolationLevel: 'Serializable' })
}
const supportsLayoutPlayer = (version: string | null) => { const v = version?.match(/^(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number); return !!v && (v[0]! > 0 || v[1]! > 3 || v[1] === 3 && v[2]! >= 5) }
const targetSchema = z.object({ revisionId: z.string().uuid(), displayIds: z.array(z.string().uuid()).min(1).max(200).optional(), vehicleIds: z.array(z.string().uuid()).min(1).max(200).optional() }).strict().refine(v => Boolean(v.displayIds) !== Boolean(v.vehicleIds), 'Choose screen IDs or vehicle IDs')

export function registerLiveLayoutRoutes(app: FastifyInstance) {
  app.post('/api/admin/layout-studio/:layoutId/assign', async (request, reply) => {
    const actor = await requireRoles(request, ['SUPER_ADMIN'])
    if (!liveLayoutEnabled()) throw new ApiError('LAYOUT_ASSIGNMENT_DISABLED', 'Live layout activation requires explicit environment configuration.', 409)
    const layoutId = z.string().uuid().parse((request.params as { layoutId: string }).layoutId)
    const input = targetSchema.parse(request.body)
    const result = await prisma.$transaction(async tx => {
      const revision = await tx.layoutRevision.findFirst({ where: { id: input.revisionId, templateId: layoutId }, include: { template: true } })
      if (!revision || revision.template.state === 'ARCHIVED') throw new ApiError('NOT_FOUND', 'Published revision not found', 404)
      const delivery = standardLayoutDelivery({ id: '', revision, template: revision.template })
      if (!delivery) throw new ApiError('LAYOUT_UNSUPPORTED', 'Only validated native Standard V3 revisions can currently be assigned; custom certification remains required.', 422)
      const targets = await tx.display.findMany({ where: input.displayIds ? { id: { in: input.displayIds } } : { vehicleId: { in: input.vehicleIds! } }, select: { id: true, vehicleId: true, tags: true, appVersion: true, supportsSponsoredSlot: true, supportsDeliveryQuota: true, pairingStatus: true, state: true } })
      if (input.vehicleIds && new Set(targets.map(d => d.vehicleId)).size !== new Set(input.vehicleIds).size) throw new ApiError('LAYOUT_TARGET_INVALID', 'Each requested vehicle must have a target screen', 422)
      if (!targets.length || targets.length > 200 || input.displayIds && targets.length !== new Set(input.displayIds).size) throw new ApiError('LAYOUT_TARGET_INVALID', 'Target screens not found or group exceeds 200 screens', 422)
      if (targets.some(d => d.pairingStatus !== 'PAIRED' || ['DISABLED','DELETED','BLOCKED'].includes(d.state) || !d.tags.includes('cap:live-layout-v1') || !d.supportsSponsoredSlot || !d.supportsDeliveryQuota || !supportsLayoutPlayer(d.appVersion))) throw new ApiError('LAYOUT_DEVICE_UNSUPPORTED', 'Every target must confirm native V3 capability and a compatible player version.', 409)
      const assignments = []
      for (const target of targets) {
        await tx.layoutAssignment.updateMany({ where: { displayId: target.id, state: 'ACTIVE', revokedAt: null }, data: { state: 'REVOKED', revokedAt: new Date() } })
        const assignment = await tx.layoutAssignment.create({ data: { displayId: target.id, templateId: layoutId, revisionId: revision.id, state: 'ACTIVE', assignedBy: actor.userId, compatibility: { status: 'PENDING', contractHash: delivery.contractHash, preset: 'OORO_STANDARD_V3' } } })
        await tx.displayCommand.create({ data: { displayId: target.id, commandType: 'REFRESH_MANIFEST', expiresAt: new Date(Date.now()+300000) } })
        await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: 'LAYOUT_ASSIGNED', entityType: 'LayoutAssignment', entityId: assignment.id, after: { displayId: target.id, revisionId: revision.id }, requestId: request.id } })
        assignments.push(assignment)
      }
      return { assignments }
    }, { isolationLevel: 'Serializable' })
    return reply.send(response(request, result))
  })
  app.get('/api/admin/layout-studio/:layoutId/assignments', async (request, reply) => {
    await requirePermission(request, 'device:read')
    const layoutId = z.string().uuid().parse((request.params as {layoutId:string}).layoutId)
    const assignments = await prisma.layoutAssignment.findMany({ where: { templateId: layoutId }, orderBy: [{ assignedAt: 'desc' }, { id: 'desc' }], take: 200, include: { revision: { select: { revision: true } }, display: { select: { id: true, name: true, vehicleId: true, lastHeartbeatAt: true } } } })
    return reply.send(response(request, { assignments }))
  })
  app.post('/api/device/layout/ack', async (request, reply) => {
    const display = await authenticateDisplay(request)
    const input = z.object({ assignmentId: z.string().uuid(), revisionId: z.string().uuid(), contractHash: z.string().regex(/^[a-f0-9]{64}$/), manifestVersion: z.number().int().nonnegative(), status: z.enum(['APPLIED', 'FAILED']), errorCode: z.enum(['INVALID_LAYOUT','ASSET_UNAVAILABLE','APPLICATION_FAILED']).optional() }).strict().parse(request.body)
    const result = await prisma.$transaction(async tx => {
      const assignment = await tx.layoutAssignment.findFirst({ where: { id: input.assignmentId, displayId: display.id }, include: { revision: true, template: true } })
      if (!assignment) throw new ApiError('NOT_FOUND', 'Layout assignment not found', 404)
      const delivery = standardLayoutDelivery(assignment)
      if (assignment.state !== 'ACTIVE' || assignment.revokedAt || !delivery || input.revisionId !== delivery.revisionId || input.contractHash !== delivery.contractHash || !((assignment.compatibility as { issuedManifestVersions?: number[] }).issuedManifestVersions ?? []).includes(input.manifestVersion)) throw new ApiError('LAYOUT_ACK_CONFLICT', 'Layout acknowledgement does not match the active issued revision', 409)
      const previous = assignment.compatibility as Record<string, unknown>
      if (previous.status === input.status && previous.manifestVersion === input.manifestVersion) return assignment
      if (previous.status === 'APPLIED' && input.status === 'FAILED') throw new ApiError('LAYOUT_ACK_CONFLICT', 'An applied revision cannot be downgraded by a late failure', 409)
      const { errorCode: _previousError, ...report } = previous
      const updated = await tx.layoutAssignment.update({ where: { id: assignment.id }, data: { compatibility: { ...report, status: input.status, manifestVersion: input.manifestVersion, acknowledgedAt: new Date().toISOString(), ...(input.status === 'FAILED' ? { errorCode: input.errorCode ?? 'APPLICATION_FAILED' } : {}) } as Prisma.InputJsonValue } })
      await tx.auditLog.create({ data: { action: 'LAYOUT_'+input.status, entityType: 'LayoutAssignment', entityId: assignment.id, after: { displayId: display.id, revisionId: input.revisionId, manifestVersion: input.manifestVersion }, requestId: request.id } })
      return updated
    }, { isolationLevel: 'Serializable' })
    return reply.send(response(request, result))
  })
}
