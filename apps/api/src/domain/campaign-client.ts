import type { PrismaClient } from '@prisma/client'

/** Accounts OORO staff may create a campaign for: verified brands and businesses, one entry per organisation. */
export async function findCampaignClients(db: PrismaClient, query: { email?: string; organizationId?: string; search?: string; skip?: number; take?: number }) {
  const email = query.email?.trim().toLowerCase()
  const search = query.search?.trim()
  const contains = (value: string) => ({ contains: value, mode: 'insensitive' as const })
  const accountWhere = email ? { email: { equals: email, mode: 'insensitive' as const } } : search ? { OR: [{ email: contains(search) }, { name: contains(search) }] } : null
  const matches = accountWhere ? (await db.webAccount.findMany({ where: accountWhere, select: { id: true } })).map(item => item.id) : []
  const where = {
    organization: { type: { in: ['BRAND', 'BUSINESS'] }, verificationStatus: 'VERIFIED' },
    ...(query.organizationId ? { organizationId: query.organizationId } : {}),
    ...(email ? { userId: { in: matches } } : search ? { OR: [{ userId: { in: matches } }, { organization: { name: contains(search) } }] } : {}),
  }
  const [total, members] = await Promise.all([
    db.organizationMember.count({ where }),
    db.organizationMember.findMany({ where, include: { organization: { select: { name: true, type: true } } }, orderBy: [{ organization: { name: 'asc' } }, { id: 'asc' }], skip: query.skip ?? 0, take: Math.min(query.take ?? 50, 100) }),
  ])
  const accounts = new Map((await db.webAccount.findMany({ where: { id: { in: members.map(item => item.userId) } }, select: { id: true, email: true, name: true } })).map(item => [item.id, item]))
  const clients = members.flatMap(member => {
    const account = accounts.get(member.userId)
    return account ? [{ userId: account.id, organizationId: member.organizationId, email: account.email, name: account.name, organization: member.organization.name, type: member.organization.type }] : []
  })
  return { clients, total }
}
