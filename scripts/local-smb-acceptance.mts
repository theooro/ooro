// Run only with a disposable PostgreSQL database and the local Next server.
// This process owns the backend socket and substitutes all provider calls.
import { randomUUID, createHmac, createHash } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { PrismaClient } from '@prisma/client'

const dbUrl = new URL(process.env.DATABASE_URL ?? '')
assert.ok(['127.0.0.1:55432', '127.0.0.1:55438'].includes(dbUrl.host))
const serveOnly = process.argv.includes('--serve-only')
assert.ok(dbUrl.pathname === '/ooro_audit' || dbUrl.pathname === '/ooro_radius' || (serveOnly && dbUrl.pathname === '/ooro_fleet'))
assert.equal(dbUrl.search, '')
assert.equal(process.env.OORO_LOCAL_ACCEPTANCE, 'true')
const origin = 'http://127.0.0.1:3137'
const backend = 'http://127.0.0.1:18337'
const bridge = process.env.OORO_LOCAL_RADIUS_FIXTURE_DIR
const image = readFileSync('apps/screen-android/app/src/debug/assets/render-test/landscape.png')
const secret = randomUUID()
const point = { latitude: 12, longitude: 77 }
Object.assign(process.env, {
  DOTENV_CONFIG_PATH: '/dev/null', RAZORPAY_MODE: 'test', RAZORPAY_KEY_ID: 'rzp_test_local',
  RAZORPAY_KEY_SECRET: randomUUID(), RAZORPAY_WEBHOOK_SECRET: secret, EMAIL_PROVIDER_API_KEY: '',
  OORO_RADIUS_POLICY: JSON.stringify({ ...point, version: 1, allocation: 'EMPTY_PRIMARY_ONLY', billing: 'COMPLETED_PLAY',
      overlap: 'LEAST_RECENTLY_SERVED', entryMarginMeters: 15, coverageMeters: 3000, radii: [500],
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
// Simulate a gateway failure after the debit commits. Only a replay of
// the same proof can recover the acknowledgement without a second charge.
let lostEvent: string | undefined
let acknowledgedReplay = false
if (bridge && !serveOnly) {
  app.addHook('onSend', async (request, response, payload) => {
    if (request.url !== '/api/v1/device/radius/proof' || response.statusCode !== 200 || typeof payload !== 'string') return payload
    const { data } = JSON.parse(payload)
    if (!lostEvent && data?.chargedPaise === '100' && data.eventId) {
      lostEvent = data.eventId
      response.code(503)
      return JSON.stringify({ error: { code: 'FIXTURE_LOST_ACK' } })
    }
    if (lostEvent && data?.duplicate && data.eventId === lostEvent) acknowledgedReplay = true
    return payload
  })
}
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
  const portal = await user.newPage()
  await portal.goto('/radius')
  await portal.getByLabel('Local business name and address').fill('Local store')
  await portal.getByRole('button', { name: 'Apply for access' }).click()
  await portal.getByText('Local store · PENDING').waitFor()
  assert.equal(await portal.getByText('Submit for review').count(), 0)
  await web(base + 'wallet', undefined, 403)
  await web('/api/admin/v1/radius', { kind: 'business', id: account.id, status: 'APPROVED' })
  await portal.reload()
  await portal.getByText('Request local delivery').waitFor()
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
    submitterUserId: account.id, submitterEmail: email, fileName: 'landscape.png', type: 'IMAGE',
    storageKey: 'fixture', url: 'https://example.test/landscape.png', checksum: createHash('sha256').update(image).digest('hex'),
    mimeType: 'image/png', sizeBytes: BigInt(image.length), durationSeconds: bridge ? 6 : 1 } })
  await web('/api/admin/creatives', { submissionId: creative.id, status: 'APPROVED' }, 200, 'PATCH')
  const now = () => new Date().toISOString()
  const booking = await web(base + 'bookings', { ...point, requestId: randomUUID(), creativeId: creative.id,
    startsAt: now(), endsAt: new Date(Date.now()+180000).toISOString(), radiusMeters: 500, budgetPaise: 100 })
  await web('/api/admin/v1/radius', { kind: 'booking', id: booking.id, status: 'LIVE' })
  const driver = await db.driver.create({ data: { user: { create: { accountStatus: 'ACTIVE' } }, onboardingStatus: 'APPROVED' } })
  const vehicle = await db.vehicle.create({ data: { driverId: driver.id, type: 'AUTO', status: 'ACTIVE', manufacturer: 'Test', model: 'Test', registrationNumber: randomUUID() } })
  const token = randomUUID()
  const screen = await db.display.create({ data: { name: 'Fixture', deviceId: randomUUID(), vehicleId: vehicle.id,
    supportsDeliveryQuota: true, zoneConfig: { create: { layoutContractVersion: 1, layoutType: 'FULLSCREEN_AD' } },
    deviceTokenHash: createHash('sha256').update(token).digest('hex'), state: 'READY', tags: ['radius-v1', 'dim-floor-40', 'dim-max-85'], lastHeartbeatAt: new Date() } })
  const assignment = { driverId: driver.id, vehicleId: vehicle.id, displayId: screen.id }
  const access = await web('/api/admin/v1/access', { ...assignment, grant: true })
  await db.driverShift.create({ data: { ...assignment, accessId: access.id } })
  async function device(path: string, data: object) {
    const res = await user.request.post(backend + '/api/v1/device/radius/' + path, { data, headers: { authorization: 'Bearer ' + token } })
    assert.equal(res.status(), 200, path)
    return (await res.json()).data
  }
  const gps = () => ({ ...point, occurredAt: now(), source: 'GNSS', accuracyMeters: 5 })
  let eventId: string
  if (bridge) {
    // Disposable loopback services only. The harness transfers this private fixture
    // into the authorized emulator sandbox without logging a credential.
    const source = join(bridge, 'fixture.tmp')
    writeFileSync(source, JSON.stringify({ displayId: screen.id, token }), { mode: 0o600, flag: 'wx' })
    renameSync(source, join(bridge, 'fixture'))
    const until = Date.now() + 90000
    while (Date.now() < until && !acknowledgedReplay) {
      await new Promise(resolve => setTimeout(resolve, 500))
    }
    const delivery = await db.radiusPermit.findFirstOrThrow({ where: { bookingId: booking.id, displayId: screen.id, eventId: { not: null } } })
    assert.ok(delivery.eventId)
    assert.ok(acknowledgedReplay, "player did not recover the lost acknowledgement")
    assert.equal(delivery.eventId, lostEvent)
    assert.notEqual(delivery.manifestVersion, null)
    const attempts = await db.radiusPermit.findMany({ where: { displayId: screen.id }, orderBy: { issuedAt: 'asc' } })
    assert.equal(attempts.length, 2)
    assert.equal(attempts[0].eventId, null)
    assert.ok(attempts[0].expiresAt <= attempts[1].issuedAt)
    eventId = delivery.eventId
    assert.equal((await web(base + 'wallet')).availablePaise, '0')
  } else {
    const permit = await device('permit', { requestId: randomUUID(), gps: gps() })
    assert.equal(permit.bookingId, booking.id)
    assert.equal((await web(base + 'wallet')).availablePaise, '0')
    await new Promise(resolve => setTimeout(resolve, 1100))
    const proof = { permitId: permit.permitId, creativeId: creative.id, eventId: randomUUID(), checksum: creative.checksum,
      bookingId: booking.id, manifestVersion: permit.manifestVersion, durationMs: 1000, gps: gps(), completedAt: now(), zone: 'RADIUS_FILL' }
    assert.equal((await device('proof', proof)).chargedPaise, '100')
    assert.equal((await device('proof', proof)).duplicate, true)
    eventId = proof.eventId
  }
  const report = await web(base + 'report?bookingId=' + booking.id)
  assert.equal(report.length, 1)
  assert.equal(report[0].eventId, eventId)
  assert.ok(Number.isInteger(report[0].manifestVersion))
  assert.equal((await web(base + 'wallet')).entries.length, 2)
  await portal.reload()
  await portal.getByRole('button', { name: 'View playback evidence' }).click()
  await portal.getByText(eventId, { exact: false }).waitFor()
  const adminPage = await ops.newPage()
  await adminPage.goto('/admin/radius')
  await adminPage.getByText(eventId, { exact: false }).waitFor()
  for (const page of [portal, adminPage]) {
    await page.getByText(eventId, { exact: false }).filter({ hasText: 'Manifest ' + report[0].manifestVersion }).waitFor()
  }
  await adminPage.getByRole('button', { name: 'Inspect wallet' }).first().click()
  await adminPage.getByText('Ledger difference ₹0.00', { exact: false }).waitFor()
  await adminPage.goto('/admin/screens/' + screen.id)
  await adminPage.getByText('Vehicle shift history').waitFor()
  await adminPage.getByText('Driver phone · No authorized sample').waitFor()
  await adminPage.getByLabel('day starts', { exact: true }).fill('06:00')
  await adminPage.getByLabel('night starts', { exact: true }).fill('18:00')
  await adminPage.getByLabel('day level (%)', { exact: true }).fill('70')
  await adminPage.getByLabel('night level (%)', { exact: true }).fill('45')
  await adminPage.getByRole('button', { name: 'Queue schedule' }).click()
  await adminPage.getByText('Schedule submitted.', { exact: false }).waitFor()
  await adminPage.getByText('Window schedule', { exact: false }).first().waitFor()
  const shots = process.env.OORO_LOCAL_UI_EVIDENCE
  for (const [route, heading] of [['/admin', 'Operations overview'], ['/admin/screens', 'Screen fleet']]) {
    await adminPage.goto(route)
    await adminPage.getByRole('heading', { name: heading, exact: true }).waitFor()
    if (route === '/admin/screens') {
      await adminPage.getByRole('button', { name: 'Detailed table' }).click()
      await adminPage.getByRole('button', { name: 'Card view' }).click()
    }
    for (const width of [1440, 390]) {
      await adminPage.setViewportSize({ width, height: 940 })
      await adminPage.waitForLoadState('networkidle')
      assert.ok(await adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), heading + ' overflow')
      if (shots) await adminPage.screenshot({ path: join(shots, heading.replaceAll(' ', '-') + '-' + width + '.png') })
    }
    await adminPage.setViewportSize({ width: 1440, height: 940 })
  }
  console.log('PASS local sign-in, SMB, capture, review, reservation, debit, reporting')
} finally {
  await browser.close()
  await db.$disconnect()
  await app.close()
}
