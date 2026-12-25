import assert from 'node:assert/strict'
import test from 'node:test'
import { createHmac, randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { app } from './server.js'
import { hashSecret, issueTokens } from './http.js'
import { Prisma } from '@prisma/client'
import { findGuestOrder } from './domain/guest-orders.js'
import { receiptPdf } from './domain/receipt.js'

const databaseUrl = process.env.DATABASE_URL ?? ''
const enabled = process.env.OORO_GUEST_ORDER_TESTS === 'true' && /^postgresql:\/\/[^@/]+@127\.0\.0\.1:(55449|55432)\/ooro_arch_test(?:\?|$)/.test(databaseUrl)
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
  const concurrentKey = `guest-concurrent-${randomUUID()}`
  const concurrent = await Promise.all([1, 2].map(() => app.inject({ method: 'POST', url: '/api/public/campaign-orders', headers: { 'idempotency-key': concurrentKey }, payload: input })))
  assert.ok(concurrent.every((response) => response.statusCode === 200))
  assert.equal(concurrent[0].json().data.orderNumber, concurrent[1].json().data.orderNumber)
  assert.equal(await prisma.guestCampaignOrder.count({ where: { idempotencyKey: concurrentKey } }), 1)
  const mismatch = await app.inject({ method: 'POST', url: '/api/public/campaign-orders', headers: { 'idempotency-key': key }, payload: { ...input, packageId: 'TPT_30D_4H_10' } })
  assert.equal(mismatch.statusCode, 409)
  const invalid = await app.inject({ method: 'POST', url: '/api/public/campaign-orders', payload: { ...input, packageId: 'missing' } })
  assert.equal(invalid.statusCode, 422)
  const badPhone = await app.inject({ method: 'POST', url: '/api/public/campaign-orders', payload: { ...input, phone: '123' } })
  assert.equal(badPhone.statusCode, 400)
  await prisma.guestCampaignOrder.deleteMany({ where: { idempotencyKey: { in: [key, concurrentKey] } } })
})

test('receipt access requires the token hash and preserves the PDF contract', { skip: !enabled }, async () => {
  const token = `fixture-${crypto.randomUUID()}`
  const row = await prisma.guestCampaignOrder.create({ data: { publicOrderNumber: `OORO-TEST-${randomUUID()}`, customerName: 'Receipt Guest', customerEmail: 'receipt-test@example.test', customerPhone: '+919876543210', businessName: 'Receipt Business', packageId: input.packageId, city: 'Tirupati', autos: 5, hoursPerDay: 4, campaignDurationDays: 30, subtotal: 3000, total: 3000, currency: 'INR', status: 'PAID', receiptNumber: `OR-TEST-${randomUUID()}`, receiptAccessTokenHash: hashSecret(token) } })
  const denied = await app.inject({ method: 'GET', url: `/api/public/campaign-orders/${row.publicOrderNumber}/receipt` })
  assert.equal(denied.statusCode, 401)
  const wrongOwner = await app.inject({ method: 'GET', url: `/api/public/campaign-orders/${row.publicOrderNumber}/receipt`, headers: { 'x-order-access-token': `not-${token}` } })
  assert.equal(wrongOwner.statusCode, 401)
  const allowed = await app.inject({ method: 'GET', url: `/api/public/campaign-orders/${row.publicOrderNumber}/receipt`, headers: { 'x-order-access-token': token } })
  assert.equal(allowed.statusCode, 200)
  assert.match(allowed.headers['content-type'] ?? '', /application\/pdf/)
  await prisma.guestCampaignOrder.delete({ where: { id: row.id } })
})

test('commercial requests are visible to finance staff and cannot convert before paid status', { skip: !enabled }, async () => {
  const suffix = randomUUID()
  const order = await prisma.guestCampaignOrder.create({ data: { publicOrderNumber: `OORO-ADMIN-${suffix}`, customerName: 'Admin Guest', customerEmail: `admin-guest-${suffix}@example.test`, customerPhone: '+919876543210', businessName: 'Admin Business', campaignNotes: 'Synthetic requirements', websiteOrInstagram: 'https://example.test', packageId: input.packageId, city: 'Tirupati', autos: 5, hoursPerDay: 4, campaignDurationDays: 30, subtotal: new Prisma.Decimal('499.99'), total: new Prisma.Decimal('499.99'), currency: 'INR', status: 'CREATED' } })
  const users = await Promise.all(['FINANCE', 'OPERATIONS', 'SUPPORT'].map((role) => prisma.user.create({ data: { email: `${role.toLowerCase()}-${suffix}@example.test`, role, accountStatus: 'ACTIVE' } })))
  const tokens = await Promise.all(users.map((user) => issueTokens(user.id, user.role, undefined, { mfaVerifiedAt: new Date() })))
  const headers = tokens.map((token) => ({ authorization: `Bearer ${token.accessToken}` }))
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/orders' })).statusCode, 401)
  assert.equal((await app.inject({ method: 'GET', url: `/api/admin/orders?search=${encodeURIComponent(order.publicOrderNumber)}`, headers: headers[2] })).statusCode, 403)
  const list = await app.inject({ method: 'GET', url: `/api/admin/orders?search=${encodeURIComponent(order.publicOrderNumber)}`, headers: headers[0] })
  assert.equal(list.statusCode, 200, list.body)
  assert.equal(list.json().data[0].orderNumber, order.publicOrderNumber)
  const detail = await app.inject({ method: 'GET', url: `/api/admin/orders/${order.publicOrderNumber}`, headers: headers[0] })
  assert.equal(detail.statusCode, 200)
  assert.equal(detail.json().data.campaignNotes, 'Synthetic requirements')
  assert.equal(detail.json().data.websiteOrInstagram, 'https://example.test')
  const conversion = await app.inject({ method: 'POST', url: `/api/admin/orders/${order.publicOrderNumber}/create-campaign`, headers: headers[1] })
  assert.equal(conversion.statusCode, 409)
  assert.equal(conversion.json().error.code, 'ORDER_NOT_PAID')
  assert.equal((await prisma.guestCampaignOrder.findUniqueOrThrow({ where: { id: order.id } })).campaignId, null)
  await prisma.session.deleteMany({ where: { userId: { in: users.map((user) => user.id) } } })
  await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
  await prisma.guestCampaignOrder.delete({ where: { id: order.id } })
})

test('signed Razorpay capture webhook reconciles payment, handles order, and deduplicates delivery', { skip: !enabled || !process.env.RAZORPAY_WEBHOOK_SECRET }, async () => {
  const suffix = randomUUID()
  const order = await prisma.guestCampaignOrder.create({ data: { publicOrderNumber: `OORO-WEBHOOK-${suffix}`, customerName: 'Webhook Guest', customerEmail: 'webhook-test@example.test', customerPhone: '+919876543210', businessName: 'Webhook Business', packageId: input.packageId, city: 'Tirupati', autos: 5, hoursPerDay: 4, campaignDurationDays: 30, subtotal: 3000, total: 3000, currency: 'INR', status: 'PAYMENT_PENDING', razorpayOrderId: `order_${suffix}` } })
  const deliver = async (event: string, eventId: string, orderId: string, amount = 300000) => {
    const raw = JSON.stringify({ event, payload: { payment: { entity: { id: `pay_${suffix}`, order_id: orderId, amount, currency: 'INR' } } } })
    const signature = createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!).update(raw).digest('hex')
    return app.inject({ method: 'POST', url: '/api/webhooks/razorpay', headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature, 'x-razorpay-event-id': eventId }, payload: raw })
  }
  const first = await deliver('payment.captured', `event_${suffix}`, order.razorpayOrderId!)
  assert.equal(first.statusCode, 200, first.body)
  const paid = await prisma.guestCampaignOrder.findUniqueOrThrow({ where: { id: order.id } })
  assert.equal(paid.status, 'PAID')
  const retry = await deliver('payment.captured', `event_${suffix}`, order.razorpayOrderId!)
  assert.equal(retry.json().data.duplicate, true)
  const failedAfterCapture = await deliver('payment.failed', `failed_${suffix}`, order.razorpayOrderId!)
  assert.equal(failedAfterCapture.statusCode, 200)
  assert.equal((await prisma.guestCampaignOrder.findUniqueOrThrow({ where: { id: order.id } })).status, 'PAID')
  const concurrent = await Promise.all([deliver('payment.captured', `capture_a_${suffix}`, order.razorpayOrderId!), deliver('payment.captured', `capture_b_${suffix}`, order.razorpayOrderId!)])
  assert.ok(concurrent.every((response) => response.statusCode === 200))
  const afterConcurrent = await prisma.guestCampaignOrder.findUniqueOrThrow({ where: { id: order.id } })
  assert.equal(afterConcurrent.receiptNumber, paid.receiptNumber)
  assert.equal(afterConcurrent.razorpayPaymentId, paid.razorpayPaymentId)
  const unknown = await deliver('payment.captured', `unknown_${suffix}`, `order_missing_${suffix}`)
  assert.equal(unknown.statusCode, 200)
  await prisma.guestCampaignOrder.delete({ where: { id: order.id } })
  await prisma.razorpayWebhookEvent.deleteMany({ where: { eventId: { in: [`event_${suffix}`, `failed_${suffix}`, `capture_a_${suffix}`, `capture_b_${suffix}`, `unknown_${suffix}`] } } })
})

test('Razorpay amount mismatch enters manual review without marking an order paid', { skip: !enabled || !process.env.RAZORPAY_WEBHOOK_SECRET }, async () => {
  const suffix = randomUUID()
  const order = await prisma.guestCampaignOrder.create({ data: { publicOrderNumber: `OORO-MISMATCH-${suffix}`, customerName: 'Mismatch Guest', customerEmail: 'mismatch-test@example.test', customerPhone: '+919876543210', businessName: 'Mismatch Business', packageId: input.packageId, city: 'Tirupati', autos: 5, hoursPerDay: 4, campaignDurationDays: 30, subtotal: new Prisma.Decimal('499.99'), total: new Prisma.Decimal('499.99'), currency: 'INR', status: 'PAYMENT_PENDING', razorpayOrderId: `order_mismatch_${suffix}` } })
  const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: `pay_mismatch_${suffix}`, order_id: order.razorpayOrderId, amount: 50000, currency: 'INR' } } } })
  const signature = createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!).update(raw).digest('hex')
  const response = await app.inject({ method: 'POST', url: '/api/webhooks/razorpay', headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature, 'x-razorpay-event-id': `mismatch_${suffix}` }, payload: raw })
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().data.reviewRequired, true)
  const changed = await prisma.guestCampaignOrder.findUniqueOrThrow({ where: { id: order.id } })
  assert.equal(changed.status, 'PAYMENT_STATUS_MISMATCH')
  assert.equal(changed.failureReason, 'RAZORPAY_AMOUNT_OR_CURRENCY_MISMATCH')
  assert.equal(changed.paymentCapturedAt, null)
  await prisma.guestCampaignOrder.delete({ where: { id: order.id } })
  await prisma.razorpayWebhookEvent.delete({ where: { eventId: `mismatch_${suffix}` } })
})

test('API readiness follows PostgreSQL connectivity while liveness remains available', { skip: !enabled }, async () => {
  assert.equal((await app.inject({ method: 'GET', url: '/health/live' })).statusCode, 200)
  assert.equal((await app.inject({ method: 'GET', url: '/health/ready' })).statusCode, 200)
})

test('webhook database failure remains retryable and event insertion crash window is idempotent', { skip: !enabled || !process.env.RAZORPAY_WEBHOOK_SECRET }, async () => {
  const suffix = randomUUID().replaceAll('-', '')
  const order = await prisma.guestCampaignOrder.create({ data: { publicOrderNumber: `OORO-RETRY-${suffix}`, customerName: 'Retry Guest', customerEmail: 'retry-test@example.test', customerPhone: '+919876543210', businessName: 'Retry Business', packageId: input.packageId, city: 'Tirupati', autos: 5, hoursPerDay: 4, campaignDurationDays: 30, subtotal: 3000, total: 3000, currency: 'INR', status: 'PAYMENT_PENDING', razorpayOrderId: `order_retry_${suffix}` } })
  const eventId = `retry_${suffix}`
  const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: `pay_retry_${suffix}`, order_id: order.razorpayOrderId, amount: 300000, currency: 'INR' } } } })
  const signature = createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!).update(raw).digest('hex')
  const deliver = () => app.inject({ method: 'POST', url: '/api/webhooks/razorpay', headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature, 'x-razorpay-event-id': eventId }, payload: raw })
  const failUpdate = `synthetic_fail_update_${suffix}`
  await prisma.$executeRawUnsafe(`CREATE FUNCTION "${failUpdate}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD."id" = '${order.id}' THEN RAISE EXCEPTION 'synthetic PostgreSQL outage'; END IF; RETURN NEW; END $$`)
  await prisma.$executeRawUnsafe(`CREATE TRIGGER "${failUpdate}" BEFORE UPDATE ON "GuestCampaignOrder" FOR EACH ROW EXECUTE FUNCTION "${failUpdate}"()`)
  assert.equal((await deliver()).statusCode, 500)
  assert.equal(await prisma.razorpayWebhookEvent.count({ where: { eventId } }), 0)
  await prisma.$executeRawUnsafe(`DROP TRIGGER "${failUpdate}" ON "GuestCampaignOrder"`)
  await prisma.$executeRawUnsafe(`DROP FUNCTION "${failUpdate}"()`)
  const failEventInsert = `synthetic_fail_insert_${suffix}`
  await prisma.$executeRawUnsafe(`CREATE FUNCTION "${failEventInsert}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."eventId" = '${eventId}' THEN RAISE EXCEPTION 'synthetic event store crash'; END IF; RETURN NEW; END $$`)
  await prisma.$executeRawUnsafe(`CREATE TRIGGER "${failEventInsert}" BEFORE INSERT ON "RazorpayWebhookEvent" FOR EACH ROW EXECUTE FUNCTION "${failEventInsert}"()`)
  assert.equal((await deliver()).statusCode, 500)
  assert.equal((await prisma.guestCampaignOrder.findUniqueOrThrow({ where: { id: order.id } })).status, 'PAID')
  await prisma.$executeRawUnsafe(`DROP TRIGGER "${failEventInsert}" ON "RazorpayWebhookEvent"`)
  await prisma.$executeRawUnsafe(`DROP FUNCTION "${failEventInsert}"()`)
  assert.equal((await deliver()).statusCode, 200)
  assert.equal((await prisma.razorpayWebhookEvent.count({ where: { eventId } })), 1)
  const final = await prisma.guestCampaignOrder.findUniqueOrThrow({ where: { id: order.id } })
  assert.equal(final.status, 'PAID')
  await prisma.guestCampaignOrder.delete({ where: { id: order.id } })
  await prisma.razorpayWebhookEvent.delete({ where: { eventId } })
})

test('fractional historical amounts survive PostgreSQL reads and receipt rendering exactly', { skip: !enabled }, async () => {
  const cases = [['500.00', '500.00'], ['499.99', '499.99'], ['500.50', '500.50'], ['1234.56', '1234.56']] as const
  const rows = await Promise.all(cases.map(([amount]) => prisma.guestCampaignOrder.create({ data: { publicOrderNumber: `OORO-MONEY-${randomUUID()}`, customerName: 'Money Guest', customerEmail: 'money-test@example.test', customerPhone: '+919876543210', businessName: 'Money Business', packageId: input.packageId, city: 'Tirupati', autos: 5, hoursPerDay: 4, campaignDurationDays: 30, subtotal: new Prisma.Decimal(amount), total: new Prisma.Decimal(amount), currency: 'INR', status: 'PAID', receiptNumber: `OR-MONEY-${randomUUID()}`, receiptAccessTokenHash: hashSecret(randomUUID()) } })))
  for (const [index, [amount, expected]] of cases.entries()) {
    const order = await findGuestOrder(rows[index].publicOrderNumber)
    assert.equal(order?.amountMinor, BigInt(amount.replace('.', '')).toString())
    assert.ok(receiptPdf(order!).toString().includes(`INR ${expected}`))
  }
  await prisma.guestCampaignOrder.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } })
})

test('a release that reads money as integers fails instead of truncating paise', { skip: !enabled }, async () => {
  // Releases before the decimal columns declare these four names as Int.
  for (const column of ['subtotal', 'tax', 'total', 'refundAmount'])
    await assert.rejects(prisma.$queryRawUnsafe(`SELECT "${column}" FROM "GuestCampaignOrder" LIMIT 1`), /does not exist/, column)
  await prisma.$disconnect()
})
