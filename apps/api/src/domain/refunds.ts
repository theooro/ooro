/** A refund is asked for by one person and entered in the ledger when another approves it. */
import type { Prisma } from '@prisma/client'
import { notFound } from '../errors.js'
import { CampaignPaymentError, checkRefund, recordRefund } from './campaign-payment.js'
import { secondPerson } from './second-person.js'

type Actor = { userId: string; role: string }
type Ask = { campaignId: string; reference: string; amountPaise: number; note?: string }

const audit = (tx: Prisma.TransactionClient, actor: Actor, action: string, id: string, after: Prisma.InputJsonValue) =>
  tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action, entityType: 'RefundRequest', entityId: id, after } })

export async function requestRefund(tx: Prisma.TransactionClient, input: Ask, actor: Actor) {
  const { reference, repeated } = await checkRefund(tx, { ...input, actorId: actor.userId, actorRole: actor.role })
  if (repeated) return { alreadyRecorded: true }
  const held = await tx.refundRequest.findFirst({ where: { reference, status: 'PENDING' } })
  if (held) {
    if (held.campaignId === input.campaignId && held.amountPaise === BigInt(input.amountPaise)) return { pendingApproval: true, requestId: held.id }
    throw new CampaignPaymentError('REFERENCE_USED', 'This reference is waiting for approval on another refund.')
  }
  const request = await tx.refundRequest.create({ data: { campaignId: input.campaignId, amountPaise: BigInt(input.amountPaise), reference, note: input.note!.trim(), requestedBy: actor.userId } })
  await audit(tx, actor, 'CAMPAIGN_REFUND_REQUESTED', request.id, { campaignId: input.campaignId, reference, amountPaise: input.amountPaise })
  return { pendingApproval: true, requestId: request.id }
}

export async function decideRefund(tx: Prisma.TransactionClient, id: string, approve: boolean, actor: Actor) {
  await tx.$queryRaw`SELECT 1 FROM "RefundRequest" WHERE id = ${id}::uuid FOR UPDATE`
  const request = await tx.refundRequest.findUnique({ where: { id } })
  if (!request) throw notFound('Refund request not found')
  const status = approve ? 'APPROVED' : 'REJECTED'
  if (request.status === status) return request
  if (request.status !== 'PENDING') throw new CampaignPaymentError('REFERENCE_USED', `This request was already ${request.status.toLowerCase()}.`)
  if (approve) {
    secondPerson(actor.userId, request.requestedBy)
    await recordRefund(tx, { campaignId: request.campaignId, reference: request.reference, amountPaise: Number(request.amountPaise), note: request.note, actorId: actor.userId, actorRole: actor.role })
  }
  const updated = await tx.refundRequest.update({ where: { id }, data: { status, decidedBy: actor.userId, decidedAt: new Date() } })
  await audit(tx, actor, `CAMPAIGN_REFUND_${status}`, id, { campaignId: request.campaignId, requestedBy: request.requestedBy, amountPaise: request.amountPaise.toString() })
  return updated
}
