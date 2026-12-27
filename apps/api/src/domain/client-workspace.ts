import { Prisma, type PrismaClient } from '@prisma/client'
import { adminRoles } from './admin-auth.js'

export const CLIENT_TYPES = ['BRAND', 'BUSINESS', 'AGENCY']
const PAGE = 25

/** Every campaign belonging to the organisation: made by a member, or run by it as an agency. */
export function clientCampaigns(organizationId: string, accounts: Array<{ id: string; email: string }>): Prisma.CampaignWhereInput {
  return { OR: [
    { userId: { in: accounts.map(account => account.id) } },
    { ownerEmail: { in: accounts.map(account => account.email), mode: 'insensitive' } },
    { agencyOrganizationId: organizationId },
  ] }
}

async function members(db: PrismaClient, organizationId: string) {
  const rows = await db.organizationMember.findMany({ where: { organizationId }, orderBy: { createdAt: 'asc' } })
  const accounts = await db.webAccount.findMany({ where: { id: { in: rows.map(row => row.userId) } }, select: { id: true, name: true, email: true, phone: true } })
  return rows.flatMap(row => { const account = accounts.find(item => item.id === row.userId); return account ? [{ ...account, role: row.role }] : [] })
}

export async function listClients(db: PrismaClient, query: { search?: string; type?: string; skip?: number; managerId?: string; searchPeople?: boolean } = {}) {
  const search = query.search?.trim()
  const contains = { contains: search ?? '', mode: 'insensitive' as const }
  // Searching by person reveals where they belong, so it needs access to contacts.
  const matched = search && query.searchPeople ? (await db.webAccount.findMany({ where: { OR: [{ name: contains }, { email: contains }] }, select: { id: true } })).map(item => item.id) : []
  const where: Prisma.OrganizationWhereInput = {
    type: query.type && CLIENT_TYPES.includes(query.type) ? query.type : { in: CLIENT_TYPES },
    ...(query.managerId ? { accountManagerId: query.managerId } : {}),
    ...(search ? { OR: [{ name: contains }, { members: { some: { userId: { in: matched } } } }] } : {}),
  }
  const [total, organizations] = await Promise.all([
    db.organization.count({ where }),
    db.organization.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: query.skip ?? 0, take: PAGE, include: { members: { select: { userId: true } } } }),
  ])
  const accounts = await db.webAccount.findMany({ where: { id: { in: organizations.flatMap(item => item.members.map(member => member.userId)) } }, select: { id: true, email: true } })
  const managers = await db.user.findMany({ where: { id: { in: organizations.flatMap(item => item.accountManagerId ?? []) } }, select: { id: true, name: true, email: true } })
  const clients = await Promise.all(organizations.map(async organization => {
    const own = accounts.filter(account => organization.members.some(member => member.userId === account.id))
    const scope = clientCampaigns(organization.id, own)
    const [campaigns, active] = await Promise.all([db.campaign.count({ where: scope }), db.campaign.count({ where: { AND: [scope, { status: 'ACTIVE' }] } })])
    const manager = managers.find(item => item.id === organization.accountManagerId)
    return { id: organization.id, name: organization.name, type: organization.type, verificationStatus: organization.verificationStatus, manager: manager ? manager.name || manager.email : null, members: own.length, campaigns, active }
  }))
  return { total, pageSize: PAGE, clients }
}

/** Contacts, money and history are loaded only for staff allowed to see them. */
export async function clientProfile(db: PrismaClient, organizationId: string, access: { contacts: boolean; finance: boolean; audit: boolean }, query: { campaignSkip?: number } = {}, now = new Date()) {
  const organization = await db.organization.findFirst({ where: { id: organizationId, type: { in: CLIENT_TYPES } } })
  if (!organization) return null
  const people = await members(db, organizationId)
  const scope = clientCampaigns(organizationId, people)
  const emails = people.map(person => person.email)
  const accountIds = people.map(person => person.id)
  // A client can have any number of campaigns, so they are matched in the database, never listed here.
  const owned = Prisma.sql`SELECT c.id::text FROM "Campaign" c WHERE c."userId"::text = ANY(${accountIds}::text[]) OR lower(c."ownerEmail") = ANY(${emails.map(email => email.toLowerCase())}::text[]) OR c."agencyOrganizationId"::text = ${organizationId}`
  const since = new Date(now.getTime() - 30 * 86_400_000)
  const [statuses, campaigns, creatives, submissions, screens, plays, orders, quotes, campaignTotal] = await Promise.all([
    db.campaign.groupBy({ by: ['status'], where: scope, _count: { _all: true } }),
    db.campaign.findMany({ where: scope, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip: query.campaignSkip ?? 0, take: PAGE, select: { id: true, name: true, status: true, startsAt: true, endsAt: true, commercialFundingStatus: true, _count: { select: { assignments: { where: { active: true } } } } } }),
    db.creative.groupBy({ by: ['status'], where: { campaign: scope }, _count: { _all: true } }),
    db.creativeSubmission.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, fileName: true, status: true, createdAt: true } }),
    db.display.count({ where: { campaignAssignments: { some: { active: true, campaign: { AND: [scope, { status: { in: ['ACTIVE', 'PAUSED', 'APPROVED'] } }] } } } } }),
    db.$queryRaw<Array<{ campaignId: string; count: number }>>(Prisma.sql`SELECT "campaignId", count(*)::int AS count FROM "ProofOfPlay" WHERE status = 'VALID' AND "playbackStartedAt" >= ${since} AND "campaignId" IN (${owned}) GROUP BY "campaignId"`),
    db.guestCampaignOrder.findMany({ where: { OR: [{ userId: { in: accountIds } }, { ownerEmail: { in: emails } }] }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, status: true, createdAt: true } }),
    db.quoteRequest.findMany({ where: { ownerEmail: { in: emails } }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, status: true, createdAt: true } }),
    db.campaign.count({ where: scope }),
  ])
  let finance = null
  if (access.finance) {
    const [wallets, recharges, payments, unfunded] = await Promise.all([
      db.adBalanceAccount.findMany({ where: { accountId: { in: accountIds } }, select: { accountId: true, cachedBalancePaise: true } }),
      db.adBalanceRechargeOrder.findMany({ where: { accountId: { in: accountIds } }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, amountPaise: true, status: true, createdAt: true } }),
      db.$queryRaw<Array<{ id: string; entityId: string; after: Prisma.JsonValue; createdAt: Date }>>(Prisma.sql`SELECT id, "entityId", after, "createdAt" FROM "AuditLog" WHERE action = 'CAMPAIGN_PAYMENT_RECORDED' AND "entityType" = 'Campaign' AND "entityId" IN (${owned}) ORDER BY "createdAt" DESC LIMIT 10`),
      db.campaign.count({ where: { AND: [scope, { commercialFundingStatus: 'UNFUNDED', status: { notIn: ['ARCHIVED', 'CANCELLED', 'REJECTED', 'COMPLETED'] } }] } }),
    ])
    finance = { balancePaise: wallets.reduce((sum, wallet) => sum + wallet.cachedBalancePaise, BigInt(0)).toString(), recharges: recharges.map(item => ({ ...item, amountPaise: item.amountPaise.toString() })), payments, unfunded }
  }
  const audit = access.audit
    ? await db.$queryRaw<Array<{ id: string; action: string; actorRole: string | null; entityType: string; createdAt: Date }>>(Prisma.sql`SELECT id, action, "actorRole", "entityType", "createdAt" FROM "AuditLog" WHERE ("entityId" = ${organizationId} OR "entityId" IN (${owned})) ${access.finance ? Prisma.empty : Prisma.sql`AND action <> 'CAMPAIGN_PAYMENT_RECORDED'`} ORDER BY "createdAt" DESC LIMIT 25`)
    : null
  const manager = organization.accountManagerId ? await db.user.findUnique({ where: { id: organization.accountManagerId }, select: { id: true, name: true, email: true } }) : null
  return {
    organization: { id: organization.id, name: organization.name, type: organization.type, verificationStatus: organization.verificationStatus, website: organization.website, createdAt: organization.createdAt },
    manager, members: access.contacts ? people : null, memberCount: people.length,
    campaignTotal, pageSize: PAGE, statuses: statuses.map(item => ({ status: item.status, count: item._count._all })), campaigns,
    creatives: creatives.map(item => ({ status: item.status, count: item._count._all })), submissions, assignedScreens: screens,
    plays, orders, quotes, finance, audit,
  }
}

/** The client a campaign belongs to, for linking back from the campaign. */
export async function campaignClientOrganization(db: PrismaClient, campaignId: string) {
  const campaign = await db.campaign.findUnique({ where: { id: campaignId }, select: { userId: true, ownerEmail: true, agencyOrganizationId: true } })
  if (!campaign) return null
  const account = campaign.userId ? { id: campaign.userId } : campaign.ownerEmail ? (await db.$queryRaw<Array<{ id: string }>>`SELECT id::text AS id FROM "WebAccount" WHERE lower(email) = lower(${campaign.ownerEmail}) LIMIT 1`)[0] : null
  const membership = !campaign.agencyOrganizationId && account && /^[0-9a-f-]{36}$/i.test(account.id) ? await db.organizationMember.findFirst({ where: { userId: account.id, organization: { type: { in: CLIENT_TYPES } } }, orderBy: { createdAt: 'asc' } }) : null
  const organizationId = campaign.agencyOrganizationId ?? membership?.organizationId
  return organizationId ? db.organization.findUnique({ where: { id: organizationId }, select: { id: true, name: true } }) : null
}

export const accountManagerCandidates = (db: PrismaClient) =>
  db.user.findMany({ where: { role: { in: adminRoles }, accountStatus: 'ACTIVE' }, orderBy: [{ name: 'asc' }, { email: 'asc' }], select: { id: true, name: true, email: true } })

export async function setAccountManager(db: PrismaClient, organizationId: string, managerId: string | null, actor: { userId: string; role: string }) {
  return db.$transaction(async tx => {
    const organization = await tx.organization.findFirst({ where: { id: organizationId, type: { in: CLIENT_TYPES } }, select: { accountManagerId: true } })
    if (!organization) return 'NOT_FOUND' as const
    if (managerId && !(await tx.user.count({ where: { id: managerId, role: { in: adminRoles }, accountStatus: 'ACTIVE' } }))) return 'NOT_STAFF' as const
    await tx.organization.update({ where: { id: organizationId }, data: { accountManagerId: managerId } })
    await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: 'CLIENT_ACCOUNT_MANAGER_CHANGED', entityType: 'Organization', entityId: organizationId, before: { accountManagerId: organization.accountManagerId }, after: { accountManagerId: managerId } } })
    return 'OK' as const
  })
}
