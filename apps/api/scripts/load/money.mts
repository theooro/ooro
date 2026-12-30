/**
 * The commercial workflow end to end, with expected figures worked out here, independently of the
 * server: client funding, approval, assignment, playback, rides, earnings, payouts and radius wallets.
 */
import { createHmac, randomUUID } from 'node:crypto'
import { prisma } from '../../src/prisma.js'
import { hashSecret, issueTokens } from '../../src/http.js'
import { call, check, count, outage, request, API, sleep, startApi, stopApi } from './lib.mjs'
import { seedDriver } from './fleet.mjs'
import { adminSession, clientSession, confirmPayments, draftCampaign, setScreens, setStatus } from './publish.mjs'

const inBatches = async <T,>(items: T[], size: number, task: (item: T, index: number) => Promise<unknown>) => { for (let at = 0; at < items.length; at += size) await Promise.all(items.slice(at, at + size).map((item, index) => task(item, at + index))) }
const paise = (rupees: string) => { const [whole, part = ''] = rupees.split('.'); return BigInt(whole!) * 100n + BigInt(part.padEnd(2, '0')) }
const DURATION = 10

export async function money(run: string, rides: number, walletScreens: number, restart: boolean) {
  const outcome: Record<string, unknown> = {}
  const admin = await adminSession(`${run}m`)
  const client = await clientSession(`${run}m`, 'funder')

  // ---- client funding: recorded once per reference, to the paisa, however often it is sent
  const amounts = ['1500.50', '0.01', '999999999.99', '250', '73.7']
  const funded: Array<{ id: string; creativeId: string; reference: string; amount: string }> = []
  for (const [index, amount] of amounts.entries()) {
    const campaign = await draftCampaign(admin, run, `funded${index}`, client)
    const reference = `MONEY-${run}-${index}`
    const pay = () => admin('web payment', `/api/admin/campaigns/${campaign.id}/payment`, { body: { reference, amountRupees: amount }, expect: [409, 500] })
    const replies = await Promise.all([pay(), pay(), pay(), pay()])
    check(replies.some(reply => reply.ok), `payment ${reference} never accepted: ${replies.map(reply => reply.status)}`)
    check((await pay()).ok, `repeating payment ${reference} was refused`)
    funded.push({ ...campaign, reference, amount })
  }
  const reused = await admin('web payment', `/api/admin/campaigns/${funded[1]!.id}/payment`, { body: { reference: funded[0]!.reference, amountRupees: '1500.50' }, expect: [409] })
  check(!reused.ok, 'one payment reference funded two campaigns')
  await confirmPayments(funded.map(item => item.id))
  const ledger = await prisma.campaignLedgerEntry.findMany({ where: { campaignId: { in: funded.map(item => item.id) } } })
  check(ledger.length === funded.length, `${ledger.length} ledger payments for ${funded.length} payments`)
  const recordedPaise = ledger.reduce((sum, row) => sum + row.amountPaise, 0n)
  const expectedPaise = amounts.reduce((sum, amount) => sum + paise(amount), 0n)
  check(recordedPaise === expectedPaise, `recorded ${recordedPaise} paise, expected ${expectedPaise}`)
  outcome.funding = { campaigns: funded.length, expectedPaise: String(expectedPaise), recordedPaise: String(recordedPaise) }

  // ---- an agreed amount met in installments, each sent three times at once
  const contract = await draftCampaign(admin, run, 'contract', client)
  const money = (body: object, expect?: number[]) => admin('web payment', `/api/admin/campaigns/${contract.id}/payment`, { body, expect })
  check((await money({ action: 'AGREE', reference: 'AGREE', amountRupees: '10000.01' })).ok, 'agreed amount not recorded')
  for (const [index, amountRupees] of ['2500.00', '2500.00', '5000.01'].entries()) await Promise.all([1, 2, 3].map(() => money({ reference: `CON-${run}-${index}`, amountRupees })))
  await confirmPayments([contract.id])
  check(!(await money({ reference: `CON-${run}-over`, amountRupees: '0.01' }, [409, 422])).ok, 'money beyond the agreed amount was accepted')
  const account = ((await admin('web read', `/api/admin/campaigns/${contract.id}/payment`, { method: 'GET' })).body as { data?: { fundingStatus: string; paidPaise: string; outstandingPaise: string } } | undefined)?.data
  check(account?.fundingStatus === 'PAID' && account.paidPaise === '1000001' && account.outstandingPaise === '0', `contract account ${JSON.stringify(account)}`)

  // ---- approval and assignment
  const campaign = funded[0]!
  check((await setStatus(admin, campaign.id, 'APPROVED')).ok, 'campaign not approved')

  // ---- rides: each driver has a vehicle and screen; expected earnings are computed from what is sent
  // Synthetic rates, agreed and approved for this run only: base per ride and an incentive per minute.
  const author = await prisma.user.create({ data: { role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const plan = await prisma.compensationPlan.create({ data: { name: `Load ${run}`, createdBy: author.id, approvedBy: author.id, approvedAt: new Date(), rules: { basePaise: 800, baseBasis: 'RIDE', minDutyMinutes: 0, maxBasePerDay: 1, ridePaise: 0, adPerMinutePaise: 100, compensateCachedPlays: false } } })
  const drivers: Array<{ id: string; userId: string; token: string; device: string; display: string; expected: bigint; rideId: string; completion: string; events: object[] }> = []
  for (let index = 0; index < rides; index++) {
    const driver = await seedDriver(`load-${run}-ride${index}@example.test`)
    const vehicle = await prisma.vehicle.create({ data: { driverId: driver.id, type: 'AUTO', registrationNumber: `R${run}${index}`, manufacturer: 'Load', model: 'Synthetic', status: 'ACTIVE' } })
    const token = `ride-${run}-${index}`
    const display = await prisma.display.create({ data: { deviceId: token, name: `Ride ${run} ${index}`, deviceTokenHash: hashSecret(token), vehicleId: vehicle.id, state: 'ONLINE', pairingStatus: 'PAIRED', supportsDeliveryQuota: true, lastHeartbeatAt: new Date() } })
    await prisma.displayHeartbeat.create({ data: { displayId: display.id, occurredAt: new Date(Date.now() + 600_000) } })
    await prisma.driverCompensation.create({ data: { driverId: driver.id, planId: plan.id, effectiveFrom: new Date(Date.now() - 86_400_000), createdBy: author.id, approvedBy: author.id, approvedAt: new Date() } })
    drivers.push({ ...driver, token: driver.token, device: token, display: display.id, expected: 0n, rideId: '', completion: randomUUID(), events: [] as object[] })
  }
  check((await setScreens(admin, campaign.id, { addScreenIds: drivers.map(driver => driver.display) })).ok, 'ride screens not assigned')
  check((await setStatus(admin, campaign.id, 'ACTIVE')).ok, 'campaign not activated')
  const event = (driver: (typeof drivers)[number], eventType: string, eventId: string = randomUUID()) => call('ride event', '/api/mobility/events', driver.token, { body: { events: [{ eventId, provider: 'OORO_NATIVE', eventType }] }, expect: [409] })
  await inBatches(drivers, 10, async (driver, index) => {
    await call('duty start', '/api/driver/duty-sessions', driver.token, { body: { idempotencyKey: randomUUID() }, expect: [403, 409, 422] })
    if (!await prisma.dutySession.findFirst({ where: { driverId: driver.id, status: 'ACTIVE' } })) { count('duty sessions seeded'); await prisma.dutySession.create({ data: { driverId: driver.id, status: 'ACTIVE', startedAt: new Date() } }) }
    await event(driver, 'RIDE_ACCEPTED'); await event(driver, 'PASSENGER_PICKED_UP')
    driver.rideId = (await prisma.ride.findFirstOrThrow({ where: { driverId: driver.id } })).id
    await call('ride location', `/api/rides/${driver.rideId}/locations`, driver.token, { body: { points: [{ timestamp: new Date().toISOString(), latitude: 12.9, longitude: 77.5, accuracy: 5 }] } })
    await event(driver, 'RIDE_ACTIVE')
    const proof = (seconds: number, extra: Record<string, unknown> = {}) => ({ eventId: randomUUID(), rideId: driver.rideId, campaignId: campaign.id, creativeId: campaign.creativeId, slot: 'MAIN', deliveryGrantId: `${campaign.id}:${driver.display}`, deliveryQuotaRevision: 1, startedAt: new Date().toISOString(), expectedDuration: DURATION, actualDuration: seconds, playbackCompleted: true, timingVerified: true, ...extra })
    // Between 20 and 45 full plays, plus plays that must not earn.
    const full = 20 + (index % 26)
    const eligible = Array.from({ length: full }, () => proof(DURATION))
    const inflated = proof(1_000_000)
    driver.events = [...eligible, inflated, proof(3), proof(DURATION, { playbackCompleted: false }), proof(DURATION, { slot: 'SPONSORED' }), proof(DURATION, { campaignId: undefined, creativeId: undefined, deliveryGrantId: undefined, deliveryQuotaRevision: undefined })]
    // Every tenth ride plays no advertising at all and must still be paid its base.
    const silent = index % 10 === 9
    if (silent) driver.events = []
    // 800 paise a ride and 100 a whole minute of eligible playback; the inflated play counts as one full play.
    driver.expected = 800n + (silent ? 0n : BigInt(Math.floor((full + 1) * DURATION / 60)) * 100n)
    // As the player does: a busy or failed upload is sent again until the server answers for it.
    const upload = async () => {
      if (silent) return
      for (let attempt = 0; attempt < 60; attempt++) {
        if ((await call('proofs', '/api/device/proof-of-play', driver.device, { body: { events: driver.events } })).ok) return
        await sleep(1000 + Math.random() * 2000)
      }
      check(false, 'a ride upload was never accepted')
    }
    await Promise.all([upload(), upload(), upload()])
  })
  // A screen cannot report another campaign it was never given.
  const stranger = await draftCampaign(admin, run, 'stranger')
  const forged = await call('proofs', '/api/device/proof-of-play', drivers[0]!.device, { body: { events: [{ eventId: randomUUID(), rideId: drivers[0]!.rideId, campaignId: stranger.id, creativeId: stranger.creativeId, deliveryGrantId: `${stranger.id}:${drivers[0]!.display}`, deliveryQuotaRevision: 1, expectedDuration: DURATION, actualDuration: DURATION, playbackCompleted: true }] }, expect: [403] })
  check(forged.status === 403, `a proof for an unassigned campaign answered ${forged.status}`)

  // ---- completion, repeated and concurrent, with the API restarting in the middle of it
  const complete = (driver: (typeof drivers)[number]) => Promise.all([event(driver, 'RIDE_COMPLETED', driver.completion), event(driver, 'RIDE_COMPLETED', driver.completion), event(driver, 'RIDE_COMPLETED')])
  const completing = inBatches(drivers, 10, complete)
  if (restart) {
    outage.until = Date.now() + 120_000
    await sleep(150)
    await stopApi(); await startApi()
    outage.until = Date.now() + 1000
  }
  await completing
  await sleep(1500)
  // What the app does after a failure: send the completion again.
  await inBatches(drivers, 10, complete)
  const entries = await prisma.earningEntry.findMany({ where: { driverId: { in: drivers.map(driver => driver.id) } } })
  const wrong = drivers.filter(driver => { const own = entries.filter(entry => entry.driverId === driver.id); return own.length !== (driver.expected > 800n ? 2 : 1) || own.reduce((sum, entry) => sum + entry.amountMinor, 0n) !== driver.expected })
  check(!wrong.length, `${wrong.length} drivers with wrong earnings, e.g. expected ${wrong[0]?.expected} got ${entries.filter(entry => entry.driverId === wrong[0]?.id).map(entry => entry.amountMinor)}`)
  outcome.earnings = { rides: drivers.length, restartedDuringCompletion: restart, entries: entries.length, expectedPaise: String(drivers.reduce((sum, driver) => sum + driver.expected, 0n)), storedPaise: String(entries.reduce((sum, entry) => sum + entry.amountMinor, 0n)) }

  // ---- earnings released and paid through the staff steps, each repeated and concurrent
  const finance = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } })
  const staff = (await issueTokens(finance.id, 'FINANCE', undefined, { mfaVerifiedAt: new Date() })).accessToken
  const act = <T,>(path: string, body: object = {}, expect?: number[]) => call<T>('finance', `/api/admin/${path}`, staff, { body, expect })
  // A second finance user: whoever verifies or reviews may not be the one who releases or approves.
  const second = await prisma.user.create({ data: { role: 'FINANCE', accountStatus: 'ACTIVE' } })
  const checker = (await issueTokens(second.id, 'FINANCE', undefined, { mfaVerifiedAt: new Date() })).accessToken
  const check2 = <T,>(path: string, body: object = {}) => call<T>('finance', `/api/admin/${path}`, checker, { body })
  await inBatches(entries, 10, async entry => {
    await Promise.all([act(`earnings/${entry.id}/verify`), act(`earnings/${entry.id}/verify`)])
    await Promise.all([check2(`earnings/${entry.id}/release`), check2(`earnings/${entry.id}/release`)])
  })
  let paidPaise = 0n
  await inBatches(drivers, 10, async driver => {
    const method = (await call<{ id: string }>('payout method', '/api/payout-methods', driver.token, { body: { type: 'UPI', value: 'synthetic@okbank' } })).data!
    await act(`payout-methods/${method.id}/verify`)
    const whole = Number(driver.expected)
    // Two requests for the whole balance at once: only one can be granted.
    const asked = await Promise.all([randomUUID(), randomUUID()].map(idempotencyKey => call<{ id: string }>('payout', '/api/payouts', driver.token, { body: { payoutMethodId: method.id, amountMinor: whole, idempotencyKey }, expect: [409, 422] })))
    const granted = asked.filter(reply => reply.ok)
    check(granted.length === 1, `${granted.length} payouts granted for one balance`)
    const id = granted[0]?.data?.id
    if (!id) return
    for (const to of ['UNDER_REVIEW', 'PROCESSING', 'COMPLETED']) await Promise.all([1, 2].map(() => (to === 'PROCESSING' ? check2 : act)(`payouts/${id}/transition`, { to, reference: `UTR-${run}-${id}` })))
    const books = (await call<{ paid: string; available: string; balanced: boolean }>('finance', `/api/admin/drivers/${driver.id}/reconciliation`, staff)).data
    check(books?.balanced === true && books.available === '0' && books.paid === String(driver.expected), `books for a driver ${JSON.stringify(books)}`)
    paidPaise += BigInt(books?.paid ?? 0)
  })
  const expectedTotal = drivers.reduce((sum, driver) => sum + driver.expected, 0n)
  check(paidPaise === expectedTotal, `paid ${paidPaise} of ${expectedTotal}`)
  outcome.payout = { drivers: drivers.length, paidPaise: String(paidPaise), expectedPaise: String(expectedTotal) }

  // ---- after removal: a play from before counts however late, a play from after never does
  const removed = drivers[1] ?? drivers[0]!
  const play = (startedAt: Date) => ({ eventId: randomUUID(), campaignId: campaign.id, creativeId: campaign.creativeId, slot: 'MAIN', deliveryGrantId: `${campaign.id}:${removed.display}`, deliveryQuotaRevision: 1, startedAt: startedAt.toISOString(), expectedDuration: DURATION, actualDuration: DURATION, playbackCompleted: true })
  const before = play(new Date())
  await sleep(100)
  await setScreens(admin, campaign.id, { removeScreenIds: [removed.display] })
  await sleep(100)
  const after = play(new Date())
  await call('proofs', '/api/device/proof-of-play', removed.device, { body: { events: [before, after] } })
  const rows = await prisma.proofOfPlay.findMany({ where: { proofId: { in: [before.eventId, after.eventId] } } })
  const status = (id: string) => rows.find(row => row.proofId === id)?.status
  check(status(before.eventId) === 'VALID' && status(after.eventId) === 'REJECTED', `after removal: before=${status(before.eventId)} after=${status(after.eventId)}`)
  outcome.removal = { playedBefore: status(before.eventId), playedAfter: status(after.eventId) }

  outcome.radius = await radius(run, walletScreens)
  return outcome
}

/** Prepaid radius wallets: the one place playback debits money. */
async function radius(run: string, screenCount: number) {
  const PRICE = 100n, SPOT = { latitude: 12, longitude: 77 }
  const staff = await prisma.user.create({ data: { role: 'ADMIN', accountStatus: 'ACTIVE' } })
  const ops = (await issueTokens(staff.id, 'ADMIN', undefined, { mfaVerifiedAt: new Date() })).accessToken
  const web = randomUUID(), email = `load-${run}-radius@example.test`
  const account = await prisma.webAccount.create({ data: { name: 'Load radius', email, passwordHash: 'unused', accountType: 'BRAND' } })
  const organization = await prisma.organization.create({ data: { name: `Load radius ${run}`, type: 'BRAND', verificationStatus: 'VERIFIED', members: { create: { userId: account.id } } } })
  await prisma.webSession.create({ data: { ownerEmail: email, tokenHash: hashSecret(web), expiresAt: new Date(Date.now() + 86_400_000) } })
  const brand = <T,>(path: string, body?: object, expect?: number[]) => call<T>('radius brand', `/api/v1/smb/${path}`, web, { body, expect })
  await brand('application', { business: 'Load shop' })
  await call('radius admin', '/api/admin/v1/radius', ops, { body: { kind: 'business', id: account.id, status: 'APPROVED' } })

  // Money in: a signed webhook for a seeded order, delivered four times at once.
  const credit = BigInt(screenCount * 3) * PRICE, orderId = `order_${run}`
  await prisma.adBalanceRechargeOrder.create({ data: { accountId: account.id, razorpayOrderId: orderId, amountPaise: credit, status: 'RADIUS_PENDING' } })
  const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: `pay_${run}`, order_id: orderId, status: 'captured', amount: Number(credit), currency: 'INR' } } } })
  const webhook = () => request('radius webhook', `${API}/api/v1/webhooks/radius`, { body: raw, headers: { 'x-razorpay-signature': createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!).update(raw).digest('hex') }, expect: [409] })
  await Promise.all([webhook(), webhook(), webhook(), webhook()])
  await webhook()

  const creative = await prisma.creativeSubmission.create({ data: { organizationId: organization.id, submitterUserId: account.id, submitterEmail: email, fileName: 'a.jpg', type: 'IMAGE', status: 'APPROVED', storageKey: `load/${run}`, url: 'https://media.example.test/radius.jpg', checksum: 'c'.repeat(64), mimeType: 'image/jpeg', sizeBytes: 12n, durationSeconds: 1 } })
  // The budget allows fewer plays than the wallet, so the budget is what runs out.
  const budget = BigInt(screenCount * 2) * PRICE
  const booking = (await brand<{ id: string }>('bookings', { requestId: randomUUID(), ...SPOT, radiusMeters: 500, creativeId: creative.id, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 3_600_000).toISOString(), budgetPaise: Number(budget) })).data!
  await call('radius admin', '/api/admin/v1/radius', ops, { body: { kind: 'booking', id: booking.id, status: 'LIVE' } })

  const screens: string[] = []
  for (let index = 0; index < screenCount; index++) {
    const driver = await seedDriver(`load-${run}-radius${index}@example.test`)
    const vehicle = await prisma.vehicle.create({ data: { driverId: driver.id, type: 'AUTO', registrationNumber: `W${run}${index}`, manufacturer: 'Load', model: 'Synthetic', status: 'ACTIVE' } })
    const token = `radius-${run}-${index}`
    const display = await prisma.display.create({ data: { deviceId: token, name: `Radius ${run} ${index}`, deviceTokenHash: hashSecret(token), state: 'READY', pairingStatus: 'PAIRED', supportsDeliveryQuota: true, zoneConfig: { create: { layoutContractVersion: 1, layoutType: 'FULLSCREEN_AD' } }, tags: ['radius-v1'], lastHeartbeatAt: new Date(), vehicleId: vehicle.id } })
    const access = await call<{ id: string }>('radius admin', '/api/admin/v1/access', ops, { body: { vehicleId: vehicle.id, displayId: display.id, driverId: driver.id, grant: true } })
    await call('duty start', '/api/v1/driver/switch', driver.token, { body: { accessId: access.data?.id, expectedShiftId: null } })
    screens.push(token)
  }
  const gps = () => ({ ...SPOT, source: 'GNSS', accuracyMeters: 5, occurredAt: new Date().toISOString() })
  let completed = 0, fallbacks = 0, contention = 0
  // Each screen plays until the booking has nothing left, repeating every request and retrying conflicts.
  await Promise.all(screens.map(async token => {
    for (let round = 0, refusals = 0; round < 6 && refusals < 3; round++) {
      await call('heartbeat', '/api/device/heartbeat', token, { body: { deviceId: token, status: 'PLAYING', manifestVersion: 1, appVersion: '1.2.0' } })
      const requestId = randomUUID()
      let permit: { permitId?: string; fallback?: boolean; checksum?: string; creativeId?: string; durationSeconds?: number } | undefined
      for (let attempt = 0; attempt < 8 && !permit; attempt++) {
        const reply = await call<NonNullable<typeof permit>>('radius permit', '/api/v1/device/radius/permit', token, { body: { requestId, gps: gps() }, expect: [409] })
        if (reply.ok) permit = reply.data; else { contention++; await sleep(Math.random() * 500) }
      }
      if (!permit?.permitId) { fallbacks++; refusals++; round--; await sleep(1000); continue }
      await sleep(1200)
      const body = { permitId: permit.permitId, eventId: randomUUID(), creativeId: creative.id, checksum: creative.checksum, completedAt: new Date().toISOString(), durationMs: 1000, zone: 'RADIUS_FILL', gps: gps() }
      const prove = () => call<{ rejected?: string }>('radius proof', '/api/v1/device/radius/proof', token, { body, headers: { 'x-ooro-proof-ack': '1' }, expect: [409] })
      for (let attempt = 0; attempt < 8; attempt++) {
        const replies = await Promise.all([prove(), prove()])
        const done = replies.find(reply => reply.ok)
        if (done) { if (!done.data?.rejected) completed++; break }
        contention++; await sleep(Math.random() * 500)
      }
    }
  }))
  const wallet = await prisma.adBalanceAccount.findUnique({ where: { accountId: account.id } })
  const ledger = await prisma.adBalanceLedgerEntry.findMany({ where: { accountId: wallet?.id ?? randomUUID() } })
  const spent = await prisma.radiusBooking.findUnique({ where: { id: booking.id } })
  const plays = await prisma.radiusPermit.count({ where: { bookingId: booking.id, eventId: { not: null } } })
  const expectedSpent = BigInt(plays) * PRICE
  check(plays === completed, `${plays} plays stored, ${completed} acknowledged`)
  check(spent?.spentPaise === expectedSpent && expectedSpent <= budget, `spent ${spent?.spentPaise}, expected ${expectedSpent} within ${budget}`)
  check(wallet?.cachedBalancePaise === credit - expectedSpent, `wallet ${wallet?.cachedBalancePaise}, expected ${credit - expectedSpent}`)
  const ledgerTotal = ledger.reduce((sum, row) => sum + row.amountPaise, 0n)
  check(ledgerTotal === credit - expectedSpent, `ledger sums to ${ledgerTotal}, expected ${credit - expectedSpent}`)
  check(ledger.length === plays + 1, `${ledger.length} ledger entries for 1 credit and ${plays} plays`)
  return { screens: screenCount, creditPaise: String(credit), budgetPaise: String(budget), plays, spentPaise: String(spent?.spentPaise), walletPaise: String(wallet?.cachedBalancePaise), ledgerEntries: ledger.length, contentionRetries: contention, fallbacks }
}
