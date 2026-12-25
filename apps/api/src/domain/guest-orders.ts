import { createHmac } from 'node:crypto'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { normalizeIndianPhone } from './phone.js'
import { config } from '../config.js'
import { ApiError } from '../errors.js'
import { prisma } from '../prisma.js'
import { packageFor } from './campaign-packages.js'
import { hashSecret, randomSecret } from '../http.js'
import { fromMinorUnits, toMinorUnits } from './money.js'

export const guestOrderInput = z.object({ packageId: z.string().min(1), name: z.string().trim().min(2).max(120), email: z.string().trim().email().max(254), phone: z.string().trim().min(1).max(30), businessName: z.string().trim().min(2).max(160), gstin: z.string().trim().max(20).optional(), campaignNotes: z.string().trim().max(2000).optional(), websiteOrInstagram: z.string().trim().max(300).optional() })
export const normalizePhone = (value: string) => { const normalized = normalizeIndianPhone(value); if (!normalized) throw new ApiError('INVALID_PHONE', 'Enter a valid 10-digit Indian mobile number', 400); return normalized }
// Retained for Radius balance recharge, whose signed webhook and reconciliation
// workflow is independent from retired guest campaign checkout.
export const createRazorpayOrder = async (receipt: string, amount: number, notes: Record<string, string>) => {
  if (!config.razorpayKeyId || !config.razorpayKeySecret) throw new ApiError('PAYMENT_PROVIDER_NOT_CONFIGURED', 'Payment setup is temporarily unavailable', 503)
  if (!['test', 'live'].includes(config.razorpayMode)) throw new ApiError('RAZORPAY_MODE_NOT_CONFIGURED', 'Razorpay mode is not configured', 503)
  const expectedPrefix = config.razorpayMode === 'live' ? 'rzp_live_' : 'rzp_test_'
  if (!config.razorpayKeyId.startsWith(expectedPrefix)) throw new ApiError('RAZORPAY_KEY_MODE_MISMATCH', 'Razorpay key does not match configured mode', 503)
  const response = await fetch('https://api.razorpay.com/v1/orders', { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${config.razorpayKeyId}:${config.razorpayKeySecret}`).toString('base64')}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: amount * 100, currency: 'INR', receipt, notes }) })
  if (!response.ok) throw new ApiError('PAYMENT_PROVIDER_UNAVAILABLE', 'Payment provider is temporarily unavailable', 503)
  return await response.json() as { id: string; amount: number; currency: string }
}
export const verifyWebhookSignature = (raw: string, signature: string) => Boolean(config.razorpayWebhookSecret && createHmac('sha256', config.razorpayWebhookSecret).update(raw).digest('hex') === signature)

type GuestOrderRecord = Awaited<ReturnType<typeof prisma.guestCampaignOrder.findUnique>>
export type GuestCampaignOrder = Omit<NonNullable<GuestOrderRecord>, 'subtotal' | 'tax' | 'total' | 'refundAmount'> & { subtotal: number; tax: number; total: number; refundAmount: number | null; orderNumber: string; name: string; email: string; phone: string; amount: number; amountMinor: string; _id: string }
const legacyShape = (order: NonNullable<GuestOrderRecord>): GuestCampaignOrder => {
  const amountMinor = toMinorUnits(order.total.toString(), order.currency)
  const amount = Number(fromMinorUnits(amountMinor, order.currency))
  return { ...order, subtotal: Number(order.subtotal.toString()), tax: Number(order.tax.toString()), total: amount, refundAmount: order.refundAmount ? Number(order.refundAmount.toString()) : null, orderNumber: order.publicOrderNumber, name: order.customerName, email: order.customerEmail, phone: order.customerPhone, amount, amountMinor: amountMinor.toString(), _id: order.id }
}
export async function createGuestOrder(data: { orderNumber: string; idempotencyKey?: string; name: string; email: string; phone: string; businessName: string; gstin?: string; campaignNotes?: string; websiteOrInstagram?: string; packageId: string; city: string; autos: number; hoursPerDay: number; campaignDurationDays: number; amount: number; currency: string }) {
  const amountMinor = toMinorUnits(data.amount, data.currency)
  const exactAmount = new Prisma.Decimal(fromMinorUnits(amountMinor, data.currency))
  const values = { idempotencyKey: data.idempotencyKey, publicOrderNumber: data.orderNumber, customerName: data.name, customerEmail: data.email.toLowerCase(), customerPhone: data.phone, businessName: data.businessName, gstin: data.gstin, campaignNotes: data.campaignNotes, websiteOrInstagram: data.websiteOrInstagram, packageId: data.packageId, city: data.city, autos: data.autos, hoursPerDay: data.hoursPerDay, campaignDurationDays: data.campaignDurationDays, subtotal: exactAmount, total: exactAmount, currency: data.currency, status: 'CREATED' }
  const row = data.idempotencyKey
    ? await prisma.guestCampaignOrder.upsert({ where: { idempotencyKey: data.idempotencyKey }, create: values, update: {} })
    : await prisma.guestCampaignOrder.create({ data: values })
  if (data.idempotencyKey && (row.customerEmail !== values.customerEmail || row.customerPhone !== values.customerPhone || row.businessName !== values.businessName || row.packageId !== values.packageId || toMinorUnits(row.total.toString(), row.currency) !== amountMinor)) throw new ApiError('IDEMPOTENCY_KEY_REUSED', 'This request key was already used for a different campaign request', 409)
  return legacyShape(row)
}
export async function findGuestOrder(orderNumber: string) { const row = await prisma.guestCampaignOrder.findUnique({ where: { publicOrderNumber: orderNumber } }); return row ? legacyShape(row) : null }
export async function listGuestOrders(query: { status?: string; search?: string; skip: number; take: number }) {
  const where: Prisma.GuestCampaignOrderWhereInput = {}
  if (query.status === 'UNPAID') where.status = { in: ['CREATED', 'PAYMENT_PENDING'] }
  else if (query.status) where.status = query.status
  if (query.search) { const search = query.search; const phone = normalizeIndianPhone(search); where.OR = [{ publicOrderNumber: { contains: search, mode: 'insensitive' } }, { customerEmail: { contains: search, mode: 'insensitive' } }, { customerPhone: { contains: phone ?? search, mode: 'insensitive' } }, { businessName: { contains: search, mode: 'insensitive' } }, { customerName: { contains: search, mode: 'insensitive' } }] }
  return (await prisma.guestCampaignOrder.findMany({ where, orderBy: { createdAt: 'desc' }, skip: query.skip, take: query.take })).map(legacyShape)
}
export async function markOrderPaid(razorpayOrderId: string, paymentId: string) {
  const current = await prisma.guestCampaignOrder.findUnique({ where: { razorpayOrderId } }); if (!current) return null
  if (current.status === 'PAID' || current.status === 'FULFILLED') return { order: legacyShape(current), accessToken: null }
  const accessToken = randomSecret(32), now = new Date()
  const changed = await prisma.guestCampaignOrder.updateMany({ where: { id: current.id, status: { notIn: ['PAID', 'FULFILLED'] } }, data: { status: 'PAID', failureReason: null, razorpayPaymentId: paymentId, paymentCapturedAt: now, receiptNumber: `OR-${now.getFullYear()}-${randomSecret(5).toUpperCase()}`, receiptAccessTokenHash: hashSecret(accessToken) } })
  const order = await prisma.guestCampaignOrder.findUnique({ where: { id: current.id } })
  return order ? { order: legacyShape(order), accessToken: changed.count ? accessToken : null } : null
}
export async function markOrderFailed(razorpayOrderId: string) { const current = await prisma.guestCampaignOrder.findUnique({ where: { razorpayOrderId } }); if (!current) return null; await prisma.guestCampaignOrder.updateMany({ where: { id: current.id, status: { notIn: ['PAID', 'FULFILLED', 'PAYMENT_STATUS_MISMATCH'] } }, data: { status: 'PAYMENT_FAILED' } }); return findGuestOrder(current.publicOrderNumber) }
export async function updateGuestOrder(id: string, data: Record<string, unknown>) { const row = await prisma.guestCampaignOrder.update({ where: { id }, data: data as Prisma.GuestCampaignOrderUpdateInput }); return legacyShape(row) }
export { packageFor }
