import type { Prisma, PrismaClient } from '@prisma/client'

// Money received outside the site (bank transfer, UPI, cheque). There is no payment gateway for campaigns,
// so finance records the receipt; the reference can never fund two campaigns.
export const PAYMENT_ROLES = ['SUPER_ADMIN', 'FINANCE']

export class CampaignPaymentError extends Error {
  constructor(readonly code: 'FORBIDDEN' | 'INVALID_PAYMENT' | 'NOT_FOUND' | 'CAMPAIGN_CLOSED' | 'ALREADY_FUNDED' | 'REFERENCE_USED', message: string) { super(message) }
}

export async function recordOfflinePayment(tx: Prisma.TransactionClient, input: { campaignId: string; reference: string; amountPaise: number; actorId: string; actorRole: string; note?: string }) {
  if (!PAYMENT_ROLES.includes(input.actorRole)) throw new CampaignPaymentError('FORBIDDEN', 'Only Finance or a Super Admin can record a payment.')
  const reference = input.reference.trim().toUpperCase()
  if (!reference || reference.length > 120 || !Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) throw new CampaignPaymentError('INVALID_PAYMENT', 'Enter the bank or UPI reference and the amount received.')
  // Serializes two people recording against the same campaign.
  await tx.$queryRaw`SELECT 1 FROM "Campaign" WHERE id = ${input.campaignId}::uuid FOR UPDATE`
  const campaign = await tx.campaign.findUnique({ where: { id: input.campaignId }, select: { status: true, commercialFundingStatus: true } })
  if (!campaign) throw new CampaignPaymentError('NOT_FOUND', 'Campaign not found.')

  const key = `offline-payment:${reference}`
  const used = await tx.idempotencyKey.findUnique({ where: { key } })
  if (used) {
    const previous = used.response as { campaignId?: string; amountPaise?: number }
    if (previous.campaignId === input.campaignId && previous.amountPaise === input.amountPaise) return { alreadyRecorded: true }
    throw new CampaignPaymentError('REFERENCE_USED', 'This payment reference is already recorded.')
  }
  if (['ARCHIVED', 'CANCELLED', 'REJECTED', 'COMPLETED'].includes(campaign.status)) throw new CampaignPaymentError('CAMPAIGN_CLOSED', 'This campaign is closed.')
  if (campaign.commercialFundingStatus !== 'UNFUNDED') throw new CampaignPaymentError('ALREADY_FUNDED', `This campaign is already ${campaign.commercialFundingStatus.replaceAll('_', ' ').toLowerCase()}.`)

  await tx.idempotencyKey.create({ data: { key, scope: 'CAMPAIGN_OFFLINE_PAYMENT', response: { campaignId: input.campaignId, amountPaise: input.amountPaise }, expiresAt: new Date('9999-01-01') } })
  await tx.campaign.update({ where: { id: input.campaignId }, data: { commercialFundingStatus: 'PAID' } })
  await tx.auditLog.create({ data: { actorId: input.actorId, actorRole: input.actorRole, action: 'CAMPAIGN_PAYMENT_RECORDED', entityType: 'Campaign', entityId: input.campaignId, before: { fundingStatus: campaign.commercialFundingStatus }, after: { fundingStatus: 'PAID', reference, amountPaise: input.amountPaise, note: input.note ?? null } } })
  return { alreadyRecorded: false }
}

/** The client campaigns with no payment recorded: what Finance needs to match a receipt, and no more. */
export async function listAwaitingPayment(db: PrismaClient, query: { search?: string; skip?: number }) {
  const search = query.search?.trim()
  const contains = { contains: search ?? '', mode: 'insensitive' as const }
  const where: Prisma.CampaignWhereInput = {
    commercialFundingStatus: 'UNFUNDED',
    status: { notIn: ['ARCHIVED', 'CANCELLED', 'REJECTED', 'COMPLETED'] },
    AND: [{ OR: [{ userId: { not: null } }, { ownerEmail: { not: null } }] }, ...(search ? [{ OR: [{ name: contains }, { ownerEmail: contains }] }] : [])],
  }
  const [total, campaigns] = await Promise.all([
    db.campaign.count({ where }),
    db.campaign.findMany({ where, select: { id: true, name: true, metadata: true, ownerEmail: true, status: true, startsAt: true, endsAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: query.skip ?? 0, take: 50 }),
  ])
  return { total, campaigns: campaigns.map(({ metadata, ...item }) => ({ ...item, advertiser: typeof (metadata as Record<string, unknown> | null)?.advertiser === 'string' ? (metadata as Record<string, unknown>).advertiser as string : null })) }
}
