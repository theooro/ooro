import { prisma } from './prisma.js'
import { adminRoles } from './domain/admin-auth.js'
import { auditActionLabel } from './domain/audit-presentation.js'

export const auditSummaryFields = { id: true, createdAt: true, action: true, entityType: true, entityId: true, actorId: true, actorRole: true } as const
type Summary = { id: string; createdAt: Date; action: string; entityType: string; entityId: string; actorId: string | null; actorRole: string | null }
type Named = { id: string; name: string | null }

// Email is a fallback name for administrators only; other people are never identified by contact details.
export const auditUserName = (user: { name: string | null; email: string | null; role: string }) => user.name || (adminRoles.includes(user.role) ? user.email : null)

// Records whose names are safe to show. Applicants are deliberately absent: their identity is private to HR.
const contains = (term?: string) => ({ contains: term, mode: 'insensitive' as const })
const named: Record<string, (where: { ids?: string[]; term?: string }) => Promise<Named[]>> = {
  Campaign: ({ ids, term }) => prisma.campaign.findMany({ where: ids ? { id: { in: ids } } : { name: contains(term) }, select: { id: true, name: true }, take: ids ? undefined : 10 }),
  Display: ({ ids, term }) => prisma.display.findMany({ where: ids ? { id: { in: ids } } : { name: contains(term) }, select: { id: true, name: true }, take: ids ? undefined : 10 }),
  ScreenGroup: ({ ids, term }) => prisma.screenGroup.findMany({ where: ids ? { id: { in: ids } } : { name: contains(term) }, select: { id: true, name: true }, take: ids ? undefined : 10 }),
  PricingPlan: ({ ids, term }) => prisma.pricingPlan.findMany({ where: ids ? { id: { in: ids } } : { name: contains(term) }, select: { id: true, name: true }, take: ids ? undefined : 10 }),
  LayoutTemplate: ({ ids, term }) => prisma.layoutTemplate.findMany({ where: ids ? { id: { in: ids } } : { name: contains(term) }, select: { id: true, name: true }, take: ids ? undefined : 10 }),
  Organization: ({ ids, term }) => prisma.organization.findMany({ where: ids ? { id: { in: ids } } : { name: contains(term) }, select: { id: true, name: true }, take: ids ? undefined : 10 }),
  Creative: ({ ids, term }) => prisma.creative.findMany({ where: ids ? { id: { in: ids } } : { name: contains(term) }, select: { id: true, name: true }, take: ids ? undefined : 10 }),
  HiringJob: async ({ ids, term }) => (await prisma.hiringJob.findMany({ where: ids ? { id: { in: ids } } : { title: contains(term) }, select: { id: true, title: true }, take: ids ? undefined : 10 })).map((job) => ({ id: job.id, name: job.title })),
  User: async ({ ids, term }) => (await prisma.user.findMany({ where: ids ? { id: { in: ids } } : { role: { in: adminRoles }, name: contains(term) }, select: { id: true, name: true, email: true, role: true }, take: ids ? undefined : 10 })).map((user) => ({ id: user.id, name: auditUserName(user) })),
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function describeAuditEvents(rows: Summary[]) {
  const actorIds = [...new Set(rows.flatMap((row) => row.actorId ? [row.actorId] : []))]
  const actors = actorIds.length ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true, role: true } }) : []
  const actorNames = new Map(actors.map((user) => [user.id, auditUserName(user)]))
  const entityNames = new Map<string, string>()
  await Promise.all(Object.entries(named).map(async ([type, find]) => {
    const ids = [...new Set(rows.filter((row) => row.entityType === type && uuid.test(row.entityId)).map((row) => row.entityId))]
    if (ids.length) for (const item of await find({ ids })) if (item.name) entityNames.set(`${type}:${item.id}`, item.name)
  }))
  return rows.map((row) => ({ ...row, label: auditActionLabel(row.action), actorName: row.actorId ? actorNames.get(row.actorId) ?? null : null, entityName: entityNames.get(`${row.entityType}:${row.entityId}`) ?? null }))
}

export async function matchingAuditActions(search: string) {
  const term = search.toLowerCase()
  // Distinct actions by hopping along the action index: a GROUP BY would read every audit row.
  const actions = await prisma.$queryRaw<{ action: string }[]>`
    WITH RECURSIVE distinct_action AS (
      (SELECT "action" FROM "AuditLog" ORDER BY "action" LIMIT 1)
      UNION ALL
      SELECT (SELECT "action" FROM "AuditLog" WHERE "action" > d."action" ORDER BY "action" LIMIT 1)
      FROM distinct_action d WHERE d."action" IS NOT NULL
    )
    SELECT "action" FROM distinct_action WHERE "action" IS NOT NULL`
  return actions.map((row) => row.action).filter((action) => action.toLowerCase().includes(term) || auditActionLabel(action).toLowerCase().includes(term))
}

export async function searchAuditEntities(term: string) {
  const found = await Promise.all(Object.entries(named).map(async ([type, find]) => (await find({ term })).flatMap((item) => item.name ? [{ id: item.id, type, name: item.name }] : [])))
  return found.flat()
}
