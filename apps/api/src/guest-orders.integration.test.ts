import assert from 'node:assert/strict'
import test from 'node:test'
import { createHmac, randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { app } from './server.js'
import { hashSecret } from './http.js'

const databaseUrl = process.env.DATABASE_URL ?? ''
const enabled = process.env.OORO_GUEST_ORDER_TESTS === 'true' && /^postgresql:\/\/[^@/]+@127\.0\.0\.1:55449\/ooro_arch_test(?:\?|$)/.test(databaseUrl)
const input = { packageId: 'TPT_30D_4H_5', name: 'Test Customer', email: 'guest-order-test@example.test', phone: '9876543210', businessName: 'Test Business', campaignNotes: 'Synthetic test only' }

test('payment-free guest campaign request persists, retries idempotently, and rejects invalid requests', { skip: !enabled }, async () => {
  const key = `guest-test-${randomUUID()}`
  const first = await app.inject({ method: 'POST', url: '/api/public/campaign-orders', headers: { 'idempotency-key': key }, payload: input })
  assert.equal(first.statusCode, 200, first.body)
  const order = first.json().data
  assert.equal(order.status, 'CREATED')
  assert.equal(order.amount, 300000)
  assert.equal(order.razorpayOrderId, null)
  assert.equal(order.keyId, null)
  assert.equal(order.paymentAvailable, false)
  assert.equal(order.currency, 'INR')
  const retry = await app.inject({ method: 'POST', url: '/api/public/campaign-orders', headers: { 'idempotency-key': key }, payload: input })
  assert.equal(retry.statusCode, 200, retry.body)
  assert.equal(retry.json().data.orderNumber, order.orderNumber)
  assert.equal(await prisma.guestCampaignOrder.count({ where: { idempotencyKey: key } }), 1)
  const mismatch = await app.inject({ method: 'POST', url: '/api/public/campaign-orders', headers: { 'idempotency-key': key }, payload: { ...input, packageId: 'TPT_30D_4H_10' } })
  assert.equal(mismatch.statusCode, 409)
  const invalid = await app.inject({ method: 'POST', url: '/api/public/campaign-orders', payload: { ...input, packageId: 'missing' } })
  assert.equal(invalid.statusCode, 422)
  const badPhone = await app.inject({ method: 'POST', url: '/api/public/campaign-orders', payload: { ...input, phone: '123' } })
  assert.equal(badPhone.statusCode, 400)
  await prisma.guestCampaignOrder.deleteMany({ where: { idempotencyKey: key } })
})

test('receipt access requires the token hash and preserves the PDF contract', { skip: !enabled }, async () => {
  const token = `fixture-${crypto.randomUUID()}`
  const row = await prisma.guestCampaignOrder.create({ data: { publicOrderNumber: `OORO-TEST-${randomUUID()}`, customerName: 'Receipt Guest', customerEmail: 'receipt-test@example.test', customerPhone: '+919876543210', businessName: 'Receipt Business', packageId: input.packageId, city: 'Tirupati', autos: 5, hoursPerDay: 4, campaignDurationDays: 30, subtotal: 3000, total: 3000, currency: 'INR', status: 'PAID', receiptNumber: `OR-TEST-${randomUUID()}`, receiptAccessTokenHash: hashSecret(token) } })
  const denied = await app.inject({ method: 'GET', url: `/api/public/campaign-orders/${row.publicOrderNumber}/receipt` })
  assert.equal(denied.statusCode, 401)
  const allowed = await app.inject({ method: 'GET', url: `/api/public/campaign-orders/${row.publicOrderNumber}/receipt`, headers: { 'x-order-access-token': token } })
  assert.equal(allowed.statusCode, 200)
  assert.match(allowed.headers['content-type'] ?? '', /application\/pdf/)
  await prisma.guestCampaignOrder.delete({ where: { id: row.id } })
})

test('signed Razorpay capture webhook reconciles payment and deduplicates delivery', { skip: !enabled || !process.env.RAZORPAY_WEBHOOK_SECRET }, async () => {
  const suffix = randomUUID()
  const order = await prisma.guestCampaignOrder.create({ data: { publicOrderNumber: `OORO-WEBHOOK-${suffix}`, customerName: 'Webhook Guest', customerEmail: 'webhook-test@example.test', customerPhone: '+919876543210', businessName: 'Webhook Business', packageId: input.packageId, city: 'Tirupati', autos: 5, hoursPerDay: 4, campaignDurationDays: 30, subtotal: 3000, total: 3000, currency: 'INR', status: 'PAYMENT_PENDING', razorpayOrderId: `order_${suffix}` } })
  const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: `pay_${suffix}`, order_id: order.razorpayOrderId } } } })
  const signature = createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!).update(raw).digest('hex')
  const headers = { 'content-type': 'application/json', 'x-razorpay-signature': signature, 'x-razorpay-event-id': `event_${suffix}` }
  const first = await app.inject({ method: 'POST', url: '/api/webhooks/razorpay', headers, payload: raw })
  assert.equal(first.statusCode, 200, first.body)
  assert.equal((await prisma.guestCampaignOrder.findUniqueOrThrow({ where: { id: order.id } })).status, 'PAID')
  const retry = await app.inject({ method: 'POST', url: '/api/webhooks/razorpay', headers, payload: raw })
  assert.equal(retry.statusCode, 200, retry.body)
  assert.equal(retry.json().data.duplicate, true)
  await prisma.guestCampaignOrder.delete({ where: { id: order.id } })
  await prisma.razorpayWebhookEvent.delete({ where: { eventId: `event_${suffix}` } })
})
