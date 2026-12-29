import type { FastifyInstance } from 'fastify'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from './prisma.js'
import { requirePermission, response } from './http.js'
import { ApiError, notFound } from './errors.js'
import { adminRoles, canAdmin } from './domain/admin-auth.js'
import { canMoveCase, caseKinds, caseStage, type CaseKind } from './domain/support-cases.js'

const pageSize = 50
const listQuery = z.object({ kind: z.enum(caseKinds), view: z.enum(['open', 'resolved']).default('open'), skip: z.coerce.number().int().min(0).default(0) })
const moveBody = z.object({
  kind: z.enum(caseKinds),
  id: z.string().uuid(),
  status: z.enum(['ACKNOWLEDGED', 'ASSIGNED', 'RESOLVED']),
  assigneeId: z.string().uuid().optional(),
  note: z.string().trim().max(1000).optional(),
})

const staffRoles = adminRoles.filter(role => canAdmin(role, 'support:write'))
const assignable = { role: { in: staffRoles }, accountStatus: 'ACTIVE' }
const entity = { support: 'SupportTicket', safety: 'SafetyIncident', roadside: 'RoadsideRequest' } as const

// The three tables share the handling columns; their other fields differ.
type Stored = {
  id: string; status: string; assigneeId: string | null; resolutionNote: string | null
  driver: { user: { name: string | null; phone: string | null } }
  [key: string]: unknown
}
type Table = {
  findMany(args: object): Promise<Stored[]>
  count(args: object): Promise<number>
  findUnique(args: object): Promise<Stored | null>
  updateMany(args: object): Promise<{ count: number }>
}
const table = (db: Prisma.TransactionClient, kind: CaseKind) =>
  (kind === 'support' ? db.supportTicket : kind === 'safety' ? db.safetyIncident : db.roadsideRequest) as unknown as Table
const raisedAt = { support: 'createdAt', safety: 'occurredAt', roadside: 'createdAt' } as const

export function registerSupportCases(app: FastifyInstance) {
  app.get('/api/admin/support/cases', async (request) => {
    const auth = await requirePermission(request, 'support:read')
    const { kind, view, skip } = listQuery.parse(request.query)
    const where = { status: view === 'resolved' ? 'RESOLVED' : { not: 'RESOLVED' } }
    const [rows, total, staff] = await Promise.all([
      table(prisma, kind).findMany({
        where, skip, take: pageSize,
        // Longest waiting first in the queue; most recent first in the history.
        orderBy: [{ [raisedAt[kind]]: view === 'resolved' ? 'desc' : 'asc' }, { id: 'asc' }],
        include: { driver: { select: { user: { select: { name: true, phone: true } } } } },
      }),
      table(prisma, kind).count({ where }),
      prisma.user.findMany({ where: assignable, select: { id: true, name: true, email: true }, orderBy: { name: 'asc' } }),
    ])
    const people = staff.map(person => ({ id: person.id, name: person.name || person.email || 'Unnamed staff' }))
    const assigneeIds = rows.flatMap(row => row.assigneeId ?? [])
    const assignees = assigneeIds.length ? await prisma.user.findMany({ where: { id: { in: assigneeIds } }, select: { id: true, name: true, email: true } }) : []
    const showPhone = canAdmin(auth.role, 'driver:read')
    return response(request, {
      total,
      staff: people,
      // Roadside requests are stored against a mock provider. Nothing is sent anywhere.
      roadsidePartnerConnected: false,
      cases: rows.map(({ driver, assigneeId, status, provider: _provider, ...row }) => {
        const assignee = assignees.find(person => person.id === assigneeId)
        return {
          ...row,
          raisedAt: row[raisedAt[kind]],
          stage: caseStage(status),
          assignee: assigneeId ? { id: assigneeId, name: assignee?.name || assignee?.email || 'Former staff' } : null,
          driver: { name: driver.user.name, phone: showPhone ? driver.user.phone : null },
        }
      }),
    })
  })

  app.post('/api/admin/support/cases', async (request) => {
    const auth = await requirePermission(request, 'support:write')
    const { kind, id, status, assigneeId, note } = moveBody.parse(request.body)
    if (status === 'ASSIGNED') {
      const person = assigneeId && await prisma.user.findFirst({ where: { id: assigneeId, ...assignable }, select: { id: true } })
      if (!person) throw new ApiError('ASSIGNEE_INVALID', 'Choose an active staff member who handles support cases', 422)
    }
    const next = await prisma.$transaction(async (tx) => {
      const current = await table(tx, kind).findUnique({ where: { id } })
      if (!current) throw notFound('Case not found')
      const assignee = status === 'ASSIGNED' ? assigneeId! : current.assigneeId
      const stale = () => new ApiError('CASE_STATE_CONFLICT', 'This case cannot move to that step. Refresh and check its current status.', 409)
      if (!canMoveCase(caseStage(current.status), status)) throw stale()
      const updated = await table(tx, kind).updateMany({
        where: { id, status: current.status, assigneeId: current.assigneeId },
        data: { status, assigneeId: assignee, ...(status === 'RESOLVED' && note ? { resolutionNote: note } : {}), ...(kind === 'support' ? { updatedAt: new Date() } : {}) },
      })
      if (!updated.count) throw stale()
      await tx.auditLog.create({ data: {
        actorId: auth.userId, actorRole: auth.role, action: `CASE_${status}`, entityType: entity[kind], entityId: id,
        before: { status: current.status, assigneeId: current.assigneeId },
        after: { status, assigneeId: assignee, ...(note ? { note } : {}) },
        requestId: request.id,
      } })
      return { id, stage: status, assigneeId: assignee }
    })
    return response(request, next)
  })
}
