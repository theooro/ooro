import type { PrismaClient } from '@prisma/client'

/** Accounts OORO staff may create a campaign for: verified brands and businesses. */
export async function findCampaignClients(db: PrismaClient, query: { email?: string; search?: string }) {
  const email = query.email?.trim().toLowerCase()
  const search = query.search?.trim()
  const contains = (value: string) => ({ contains: value, mode: 'insensitive' as const })
  const matches = search ? (await db.webAccount.findMany({ where: { OR: [{ email: contains(search) }, { name: contains(search) }] }, select: { id: true }, take: 200 })).map(item => item.id) : []
  const exact = email ? await db.webAccount.findMany({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } }) : []
  const members = await db.organizationMember.findMany({
    where: {
      organization: { type: { in: ['BRAND', 'BUSINESS'] }, verificationStatus: 'VERIFIED' },
      ...(email ? { userId: { in: exact.map(item => item.id) } } : search ? { OR: [{ userId: { in: matches } }, { organization: { name: contains(search) } }] } : {}),
    },
    include: { organization: { select: { name: true, type: true } } },
    orderBy: { organization: { name: 'asc' } },
    take: 50,
  })
  const accounts = new Map((await db.webAccount.findMany({ where: { id: { in: members.map(item => item.userId) } }, select: { id: true, email: true, name: true } })).map(item => [item.id, item]))
  return members.flatMap(member => {
    const account = accounts.get(member.userId)
    return account ? [{ userId: account.id, email: account.email, name: account.name, organization: member.organization.name, type: member.organization.type }] : []
  })
}
