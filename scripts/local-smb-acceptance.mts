// Run only with a disposable PostgreSQL database and the local Next server.
// This process owns the backend socket and substitutes all provider calls.
import { randomUUID, createHmac, createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { PrismaClient } from '@prisma/client'

const dbUrl = new URL(process.env.DATABASE_URL ?? '')
assert.equal(dbUrl.host, '127.0.0.1:55432')
const serveOnly = process.argv.includes('--serve-only')
assert.ok(dbUrl.pathname === '/ooro_audit' || (serveOnly && dbUrl.pathname === '/ooro_fleet'))
assert.equal(dbUrl.search, '')
assert.equal(process.env.OORO_LOCAL_ACCEPTANCE, 'true')
const origin = 'http://127.0.0.1:3137'
const backend = 'http://127.0.0.1:18337'
const secret = randomUUID()
const point = { latitude: 12, longitude: 77 }
Object.assign(process.env, {
  DOTENV_CONFIG_PATH: '/dev/null', RAZORPAY_MODE: 'test', RAZORPAY_KEY_ID: 'rzp_test_local',
  RAZORPAY_KEY_SECRET: randomUUID(), RAZORPAY_WEBHOOK_SECRET: secret, EMAIL_PROVIDER_API_KEY: '',
  OORO_RADIUS_POLICY: JSON.stringify({ ...point, coverageMeters: 3000, radii: [500],
    pricePaise: 100, maxAgeSeconds: 30, maxAccuracyMeters: 20 }),
})
globalThis.fetch = async (url, init) => {
  assert.equal(String(url), 'https://api.razorpay.com/v1/orders')
  const { amount, currency } = JSON.parse(String(init?.body))
  return Response.json({ id: 'order_' + randomUUID(), amount, currency })
}
const { app } = await import('../apps/api/src/server.js')
const { hashPassword } = await import('../apps/api/src/domain/admin-password-auth.js')
const db = new PrismaClient()
await app.listen({ port: 18337, host: '127.0.0.1' })
if (serveOnly) await new Promise<void>(() => {})
const browser = await chromium.launch()
try {
  const user = await browser.newContext({ baseURL: origin })
  const ops = await browser.newContext({ baseURL: origin })
  const email = randomUUID() + '@example.test'
  const password = randomUUID()
  const admin = await db.user.create({ data: { email: randomUUID() + '@example.test',
    passwordHash: await hashPassword(password), role: 'ADMIN', accountStatus: 'ACTIVE' } })
  async function web(path: string, data?: object, expected = 200, method = data ? 'POST' : 'GET') {
    const ctx = path.includes('/admin/') ? ops : user
    const res = await ctx.request.fetch(path, { method, data, headers: { Origin: origin }, maxRedirects: 0 })
    assert.equal(res.status(), expected, path + ' returned ' + res.status())
    if (expected === 200) return (await res.json()).data
  }
  await web('/api/auth', { email, password, accountType: 'BRAND', name: 'Fixture', phone: '9876543210' })
  await web('/api/auth', undefined, 200, 'DELETE')
  await web('/api/auth', { email, password })
  await web('/api/auth/admin/login', { email: admin.email, password })
  const account = await db.webAccount.findUniqueOrThrow({ where: { email } })
  const org = await db.organization.create({ data: { type: 'BRAND', name: 'Local fixture',
    verificationStatus: 'VERIFIED', members: { create: { userId: account.id } } } })
  const base = '/api/v1/smb/'
  await web(base + 'application', { business: 'Local store' })
  await web(base + 'wallet', undefined, 403)
  await web('/api/admin/v1/radius', { kind: 'business', id: account.id, status: 'APPROVED' })
  const order = await web(base + 'recharge', { requestId: randomUUID(), rupees: 1 })
  const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: {
    id: randomUUID(), order_id: order.orderId, currency: 'INR', amount: 100, status: 'captured',
  } } } })
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await user.request.post(backend + '/api/v1/webhooks/radius', {
      data: raw, headers: { 'content-type': 'application/json', 'x-razorpay-signature': createHmac('sha256', secret).update(raw).digest('hex') },
    })
    assert.equal(res.status(), 200)
  }
  assert.equal((await web(base + 'wallet')).availablePaise, '100')
  const creative = await db.creativeSubmission.create({ data: { organizationId: org.id,
    submitterUserId: account.id, submitterEmail: email, fileName: 'test.jpg', type: 'IMAGE',
    storageKey: 'fixture', url: 'https://example.test/test.jpg', checksum: 'fixture',
    mimeType: 'image/jpeg', sizeBytes: 10n, durationSeconds: 1 } })
  await web('/api/admin/creatives', { submissionId: creative.id, status: 'APPROVED' }, 200, 'PATCH')
  const now = () => new Date().toISOString()
  const booking = await web(base + 'bookings', { ...point, requestId: randomUUID(), creativeId: creative.id,
    startsAt: now(), endsAt: new Date(Date.now()+60000).toISOString(), radiusMeters: 500, budgetPaise: 100 })
  await web('/api/admin/v1/radius', { kind: 'booking', id: booking.id, status: 'LIVE' })
  const driver = await db.driver.create({ data: { user: { create: { accountStatus: 'ACTIVE' } }, onboardingStatus: 'APPROVED' } })
  const vehicle = await db.vehicle.create({ data: { driverId: driver.id, type: 'AUTO', status: 'ACTIVE', manufacturer: 'Test', model: 'Test', registrationNumber: randomUUID() } })
  const token = randomUUID()
  const screen = await db.display.create({ data: { name: 'Fixture', deviceId: randomUUID(), vehicleId: vehicle.id,
    deviceTokenHash: createHash('sha256').update(token).digest('hex'), state: 'READY', tags: ['radius-v1'], lastHeartbeatAt: new Date() } })
  const assignment = { driverId: driver.id, vehicleId: vehicle.id, displayId: screen.id }
  const access = await web('/api/admin/v1/access', { ...assignment, grant: true })
  await db.driverShift.create({ data: { ...assignment, accessId: access.id } })
  async function device(path: string, data: object) {
    const res = await user.request.post(backend + '/api/v1/device/radius/' + path, { data, headers: { authorization: 'Bearer ' + token } })
    assert.equal(res.status(), 200, path)
    return (await res.json()).data
  }
  const gps = () => ({ ...point, occurredAt: now(), source: 'GNSS', accuracyMeters: 5 })
  const permit = await device('permit', { requestId: randomUUID(), gps: gps() })
  assert.equal(permit.bookingId, booking.id)
  assert.equal((await web(base + 'wallet')).availablePaise, '0')
  await new Promise(resolve => setTimeout(resolve, 1100))
  const proof = { permitId: permit.permitId, creativeId: creative.id, eventId: randomUUID(), checksum: creative.checksum,
    durationMs: 1000, completedAt: now(), gps: gps(), zone: 'RADIUS_FILL' }
  assert.equal((await device('proof', proof)).chargedPaise, '100')
  assert.equal((await device('proof', proof)).duplicate, true)
  const report = await web(base + 'report?bookingId=' + booking.id)
  assert.equal(report.length, 1)
  assert.equal(report[0].eventId, proof.eventId)
  assert.equal((await web(base + 'wallet')).entries.length, 2)
  console.log('PASS local sign-in, SMB, capture, review, reservation, debit, reporting')
} finally {
  await browser.close()
  await db.$disconnect()
  await app.close()
}
