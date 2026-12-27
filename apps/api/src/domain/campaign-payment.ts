import type { Prisma, PrismaClient } from '@prisma/client'

// Money received outside the site (bank transfer, UPI, cheque). There is no payment gateway for campaigns,
// so finance records the receipt; the reference can never fund two campaigns.
export const PAYMENT_ROLES = ['SUPER_ADMIN', 'FINANCE']

export class CampaignPaymentError extends Error {
  constructor(readonly code: 'FORBIDDEN' | 'INVALID_PAYMENT' | 'NOT_FOUND' | 'CAMPAIGN_CLOSED' | 'ALREADY_FUNDED' | 'REFERENCE_USED' | 'OVERPAYMENT' | 'REFUNDS_DISABLED' | 'CAMPAIGN_STILL_OPEN' | 'REFUND_TOO_LARGE', message: string) { super(message) }
}

const CLOSED = ['ARCHIVED', 'CANCELLED', 'REJECTED', 'COMPLETED']
type Entry = { campaignId: string; reference: string; amountPaise: number; actorId: string; actorRole: string; note?: string }

/** Checks the person and the figures, takes the campaign's row lock, and returns it with its ledger totals. */
type Payment = Entry & { override?: boolean; overrideRole?: string }

async function open(tx: Prisma.TransactionClient, input: { campaignId: string; amountPaise: number; actorRole: string }) {
  if (!PAYMENT_ROLES.includes(input.actorRole)) throw new CampaignPaymentError('FORBIDDEN', 'Only Finance or a Super Admin can record money.')
  if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) throw new CampaignPaymentError('INVALID_PAYMENT', 'Enter an amount in whole paise.')
  // Serializes two people recording against the same campaign.
  await tx.$queryRaw`SELECT 1 FROM "Campaign" WHERE id = ${input.campaignId}::uuid FOR UPDATE`
  const campaign = await tx.campaign.findUnique({ where: { id: input.campaignId }, select: { status: true, commercialFundingStatus: true, agreedAmountPaise: true } })
  if (!campaign) throw new CampaignPaymentError('NOT_FOUND', 'Campaign not found.')
  return { campaign, ...await totals(tx, input.campaignId) }
}

async function totals(db: Prisma.TransactionClient, campaignId: string) {
  const rows = await db.campaignLedgerEntry.groupBy({ by: ['type'], where: { campaignId }, _sum: { amountPaise: true } })
  const sum = (type: string) => rows.find(row => row.type === type)?._sum.amountPaise ?? BigInt(0)
  return { paidPaise: sum('PAYMENT'), refundedPaise: -sum('REFUND') }
}

const normalize = (reference: string) => {
  const value = reference.trim().toUpperCase()
  if (!value || value.length > 120) throw new CampaignPaymentError('INVALID_PAYMENT', 'Enter the bank or UPI reference.')
  return value
}

/** The same reference again is a repeat if it says the same thing, and a mistake otherwise. */
async function repeated(tx: Prisma.TransactionClient, type: 'PAYMENT' | 'REFUND', reference: string, input: Entry) {
  const previous = await tx.campaignLedgerEntry.findUnique({ where: { type_reference: { type, reference } } })
  if (!previous) return false
  if (previous.campaignId === input.campaignId && previous.amountPaise === BigInt(type === 'REFUND' ? -input.amountPaise : input.amountPaise)) return true
  throw new CampaignPaymentError('REFERENCE_USED', 'This payment reference is already recorded.')
}

/** The price staff agreed with the client. Once set, delivery waits until it has been received. */
export async function setAgreedAmount(tx: Prisma.TransactionClient, input: { campaignId: string; amountPaise: number; actorId: string; actorRole: string }) {
  const { campaign } = await open(tx, input)
  if (CLOSED.includes(campaign.status)) throw new CampaignPaymentError('CAMPAIGN_CLOSED', 'This campaign is closed.')
  if (campaign.commercialFundingStatus !== 'UNFUNDED') throw new CampaignPaymentError('ALREADY_FUNDED', 'This campaign is already funded. A change of price needs a new quote.')
  await tx.campaign.update({ where: { id: input.campaignId }, data: { agreedAmountPaise: BigInt(input.amountPaise) } })
  await tx.auditLog.create({ data: { actorId: input.actorId, actorRole: input.actorRole, action: 'CAMPAIGN_AMOUNT_AGREED', entityType: 'Campaign', entityId: input.campaignId, before: { amountPaise: campaign.agreedAmountPaise?.toString() ?? null }, after: { amountPaise: input.amountPaise } } })
}

/** Every rule a payment must meet, checked when it is recorded and again when it is confirmed. */
export async function checkPayment(tx: Prisma.TransactionClient, input: Payment) {
  const reference = normalize(input.reference)
  const { campaign, paidPaise, refundedPaise } = await open(tx, input)
  const unchanged = { reference, campaign, funded: false, repeated: true }
  if (await repeated(tx, 'PAYMENT', reference, input)) return unchanged
  // Marked paid with nothing in the ledger (an earlier release did that): its money can still be entered.
  const unledgered = campaign.commercialFundingStatus === 'PAID' && paidPaise === BigInt(0) && refundedPaise === BigInt(0)
  if (!unledgered && CLOSED.includes(campaign.status)) throw new CampaignPaymentError('CAMPAIGN_CLOSED', 'This campaign is closed.')
  if (!unledgered && campaign.commercialFundingStatus !== 'UNFUNDED') throw new CampaignPaymentError('ALREADY_FUNDED', `This campaign is already ${campaign.commercialFundingStatus.replaceAll('_', ' ').toLowerCase()}.`)

  const agreed = campaign.agreedAmountPaise
  const received = paidPaise - refundedPaise + BigInt(input.amountPaise)
  // Without an agreed amount, one recorded payment funds the campaign, as before.
  let funded = agreed === null || received >= agreed
  if (agreed !== null && received > agreed) throw new CampaignPaymentError('OVERPAYMENT', 'This is more than the agreed amount. Correct the amount, or agree a new one first.')
  if (input.override) {
    if ((input.overrideRole ?? input.actorRole) !== 'SUPER_ADMIN') throw new CampaignPaymentError('FORBIDDEN', 'Only a Super Admin can accept a different amount.')
    if (!input.note?.trim() || input.note.trim().length < 5) throw new CampaignPaymentError('INVALID_PAYMENT', 'Say why a different amount is accepted.')
    funded = true
  }
  return { reference, campaign, funded, repeated: false }
}

/** Enters confirmed money in the ledger. */
export async function recordOfflinePayment(tx: Prisma.TransactionClient, input: Payment) {
  const { reference, campaign, funded, repeated: already } = await checkPayment(tx, input)
  if (already) return { alreadyRecorded: true }
  const agreed = campaign.agreedAmountPaise
  await tx.campaignLedgerEntry.create({ data: { campaignId: input.campaignId, type: 'PAYMENT', amountPaise: BigInt(input.amountPaise), reference, actorId: input.actorId, note: input.note ?? null } })
  if (funded) await tx.campaign.update({ where: { id: input.campaignId }, data: { commercialFundingStatus: 'PAID' } })
  await tx.auditLog.create({ data: { actorId: input.actorId, actorRole: input.actorRole, action: 'CAMPAIGN_PAYMENT_RECORDED', entityType: 'Campaign', entityId: input.campaignId, before: { fundingStatus: campaign.commercialFundingStatus }, after: { fundingStatus: funded ? 'PAID' : 'UNFUNDED', reference, amountPaise: input.amountPaise, agreedAmountPaise: agreed?.toString() ?? null, override: input.override === true, note: input.note ?? null } } })
  return { alreadyRecorded: false }
}

/** Records money returned outside the platform. Off until a refund policy is approved. */
/** Every rule a refund must meet, checked when it is asked for and again when it is approved. */
export async function checkRefund(tx: Prisma.TransactionClient, input: Entry) {
  if (process.env.OORO_CAMPAIGN_REFUNDS_ENABLED !== 'true') throw new CampaignPaymentError('REFUNDS_DISABLED', 'Refunds are not enabled.')
  const reference = normalize(input.reference)
  const { campaign, paidPaise, refundedPaise } = await open(tx, input)
  if (await repeated(tx, 'REFUND', reference, input)) return { reference, held: BigInt(0), repeated: true }
  if (!input.note?.trim()) throw new CampaignPaymentError('INVALID_PAYMENT', 'Say why the money is returned.')
  if (![...CLOSED, 'STOPPED'].includes(campaign.status)) throw new CampaignPaymentError('CAMPAIGN_STILL_OPEN', 'Stop or cancel the campaign before refunding it.')
  const held = paidPaise - refundedPaise
  if (BigInt(input.amountPaise) > held) throw new CampaignPaymentError('REFUND_TOO_LARGE', 'This is more than was received.')
  return { reference, held, repeated: false }
}

export async function recordRefund(tx: Prisma.TransactionClient, input: Entry) {
  const { reference, held, repeated: already } = await checkRefund(tx, input)
  if (already) return { alreadyRecorded: true }
  await tx.campaignLedgerEntry.create({ data: { campaignId: input.campaignId, type: 'REFUND', amountPaise: BigInt(-input.amountPaise), reference, actorId: input.actorId, note: input.note } })
  if (BigInt(input.amountPaise) === held) await tx.campaign.update({ where: { id: input.campaignId }, data: { commercialFundingStatus: 'REFUNDED' } })
  await tx.auditLog.create({ data: { actorId: input.actorId, actorRole: input.actorRole, action: 'CAMPAIGN_REFUND_RECORDED', entityType: 'Campaign', entityId: input.campaignId, after: { reference, amountPaise: input.amountPaise, note: input.note } } })
  return { alreadyRecorded: false }
}

/** What a campaign costs, what has been received and returned, and what is still due. */
export async function campaignAccount(db: Prisma.TransactionClient, campaignId: string) {
  const campaign = await db.campaign.findUniqueOrThrow({ where: { id: campaignId }, select: { commercialFundingStatus: true, agreedAmountPaise: true } })
  const sums = await totals(db, campaignId)
  const due = campaign.agreedAmountPaise === null || campaign.commercialFundingStatus !== 'UNFUNDED' ? BigInt(0) : campaign.agreedAmountPaise - sums.paidPaise + sums.refundedPaise
  return { fundingStatus: campaign.commercialFundingStatus, agreedPaise: campaign.agreedAmountPaise, ...sums, outstandingPaise: due > BigInt(0) ? due : BigInt(0) }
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
