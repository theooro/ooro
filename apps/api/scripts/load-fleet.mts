/**
 * Concurrent synthetic fleet workload against a locally running API. Creates its own data and refuses
 * any database that is not a local one with "load" in its name.
 *
 *   SCREENS=500 DRIVERS=200 SECONDS=120 API=http://127.0.0.1:8081 npx tsx scripts/load-fleet.mts
 */
import { randomUUID } from 'node:crypto'
import { prisma } from '../src/prisma.js'
import { hashSecret, issueTokens } from '../src/http.js'
import { CONSENT_DOCUMENTS, CONSENT_PURPOSES } from '../src/domain/consent-documents.js'
import { consentHash } from '../src/domain/driver-consent.js'
import { enqueuePublish, runPublishJobs } from '../src/domain/campaign-publish-job.js'

if (!/@127\.0\.0\.1:\d+\/\w*load\w*/.test(process.env.DATABASE_URL ?? '')) throw new Error('Use a local database with "load" in its name')
const API = process.env.API ?? 'http://127.0.0.1:8081'
const SCREENS = Number(process.env.SCREENS ?? 500), DRIVERS = Number(process.env.DRIVERS ?? 200), SECONDS = Number(process.env.SECONDS ?? 120)
const run = randomUUID().slice(0, 8)

const timings = new Map<string, number[]>(), failures = new Map<string, number>()
async function call(kind: string, path: string, token: string, body?: unknown): Promise<any> {
  const started = performance.now()
  try {
    const response = await fetch(API + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(kind === 'admin' ? 30_000 : 15_000) })
    const text = await response.text()
    ;(timings.get(kind) ?? timings.set(kind, []).get(kind)!).push(performance.now() - started)
    if (!response.ok) { const key = `${kind} ${response.status} ${text.slice(0, 120)}`; failures.set(key, (failures.get(key) ?? 0) + 1); return null }
    return JSON.parse(text).data
  } catch (error) {
    const key = `${kind} ${(error as Error).name}`
    failures.set(key, (failures.get(key) ?? 0) + 1)
    return null
  }
}
function report(phase: string) {
  console.log(`\n== ${phase}`)
  for (const [kind, values] of [...timings].sort()) {
    values.sort((a, b) => a - b)
    const at = (share: number) => Math.round(values[Math.min(values.length - 1, Math.floor(values.length * share))]!)
    console.log(`${kind.padEnd(12)} n=${String(values.length).padStart(6)} p50=${at(0.5)}ms p95=${at(0.95)}ms p99=${at(0.99)}ms max=${at(1)}ms`)
  }
  console.log(failures.size ? [...failures].map(([key, count]) => `FAILED x${count}: ${key}`).join('\n') : 'no failed requests')
  timings.clear(); failures.clear()
}

// --- data
const campaigns = await Promise.all(Array.from({ length: 8 }, (_, index) => prisma.campaign.create({ data: { name: `Load ${run} ${index}`, status: 'ACTIVE', creatives: { create: { name: 'main', type: 'IMAGE', status: 'APPROVED' } } }, include: { creatives: true } })))
const screens = Array.from({ length: SCREENS }, (_, index) => ({ id: randomUUID(), token: `load-${run}-${index}` }))
await prisma.display.createMany({ data: screens.map((screen, index) => ({ id: screen.id, deviceId: `load-${run}-${index}`, name: `Load ${run} ${index}`, deviceTokenHash: hashSecret(screen.token), state: 'ONLINE', pairingStatus: 'PAIRED', supportsDeliveryQuota: true })) })
await prisma.displayCampaignAssignment.createMany({ data: screens.flatMap(screen => campaigns.map(campaign => ({ campaignId: campaign.id, displayId: screen.id, offlinePlaysAuthorized: null, unlimitedOfflineAuthorized: true }))) })
const drivers: Array<{ token: string; session: string }> = []
for (let index = 0; index < DRIVERS; index++) {
  const user = await prisma.user.create({ data: { email: `load-${run}-${index}@example.test`, role: 'DRIVER', accountStatus: 'ACTIVE', driver: { create: { onboardingStatus: 'APPROVED' } } }, include: { driver: true } })
  const driverId = user.driver!.id
  await prisma.driverConsentEvent.createMany({ data: CONSENT_PURPOSES.map(purpose => ({ driverId, purpose, action: 'GRANTED', version: CONSENT_DOCUMENTS[purpose].version, locale: 'en', contentHash: consentHash(purpose, 'en'), source: 'DRIVER_APP', createdAt: new Date(Date.now() - 7_200_000) })) })
  const session = await prisma.dutySession.create({ data: { driverId, status: 'ACTIVE', startedAt: new Date(Date.now() - 3_600_000) } })
  drivers.push({ token: (await issueTokens(user.id, 'DRIVER', driverId)).accessToken, session: session.id })
}
const staff = await prisma.user.create({ data: { email: `load-admin-${run}@example.test`, role: 'ADMIN', accountStatus: 'ACTIVE' } })
const admin = (await issueTokens(staff.id, 'ADMIN', undefined, { mfaVerifiedAt: new Date() })).accessToken
console.log(`seeded ${SCREENS} screens x ${campaigns.length} campaigns, ${DRIVERS} drivers`)

const sentProofs = new Set<string>(), sentPoints = new Set<string>(), ackedProofs = new Set<string>(), ackedPoints = new Set<string>()
const heartbeat = (screen: (typeof screens)[number]) => call('heartbeat', '/api/device/heartbeat', screen.token, { playbackState: 'PLAYING', screenState: 'PLAYING', networkType: 'CELLULAR', networkConnected: true, appVersion: 'load', supportsDeliveryQuota: true, latitude: 12.97, longitude: 77.59, accuracyMeters: 10, locationOccurredAt: new Date().toISOString(), timestamp: new Date().toISOString() })
const manifest = (screen: (typeof screens)[number]) => call('manifest', '/api/device/manifest', screen.token)
async function proofs(screen: (typeof screens)[number], count: number, repeat = false) {
  const events = Array.from({ length: count }, (_, index) => { const campaign = campaigns[index % campaigns.length]!; const eventId = randomUUID(); sentProofs.add(eventId); return { eventId, campaignId: campaign.id, creativeId: campaign.creatives[0]!.id, slot: 'MAIN', deliveryGrantId: `${campaign.id}:${screen.id}`, deliveryQuotaRevision: 1, startedAt: new Date(Date.now() - 8000 - index * 1000).toISOString(), endedAt: new Date(Date.now() - 2000 - index * 1000).toISOString(), expectedDuration: 6, actualDuration: 6, playbackCompleted: true } })
  for (let attempt = 0; attempt < (repeat ? 2 : 1); attempt++) for (const id of (await call('proofs', '/api/device/proof-of-play', screen.token, { events }))?.acceptedEventIds ?? []) ackedProofs.add(id)
}
async function points(driver: (typeof drivers)[number], count: number, repeat = false) {
  const batch = Array.from({ length: count }, (_, index) => { const id = randomUUID(); sentPoints.add(id); return { id, timestamp: new Date(Date.now() - (count - index) * 1000).toISOString(), latitude: 12.97, longitude: 77.59, accuracy: 8 } })
  for (let attempt = 0; attempt < (repeat ? 2 : 1); attempt++) {
    const data = await call('gps', `/api/driver/duty-sessions/${driver.session}/locations`, driver.token, { points: batch })
    for (const id of data?.acceptedIds ?? []) ackedPoints.add(id)
  }
}
/** Each actor repeats its task on its own period, starting at a random offset, until the deadline. */
const every = <T,>(actors: T[], periodMs: number, deadline: number, task: (actor: T) => Promise<unknown>) => Promise.all(actors.map(async actor => {
  for (let at = Date.now() + Math.random() * periodMs; at < deadline; at += periodMs) {
    await new Promise(resolve => setTimeout(resolve, Math.max(0, at - Date.now())))
    await task(actor)
  }
}))
const staffReads = (deadline: number) => every(Array.from({ length: 10 }, (_, i) => i), 1000, deadline, async i => call('admin', i % 2 ? '/api/admin/displays' : '/api/admin/drivers', admin))

// --- 1. steady state at the players' real intervals
let deadline = Date.now() + SECONDS * 1000
await Promise.all([every(screens, 30_000, deadline, heartbeat), every(screens, 60_000, deadline, manifest), every(screens, 60_000, deadline, s => proofs(s, 4)), every(drivers, 30_000, deadline, d => points(d, 1)), staffReads(deadline)])
report(`steady state, ${SECONDS}s`)

// --- 2. every screen and driver reconnects at once with a backlog, and resends it
const started = Date.now()
await Promise.all([...screens.map(async screen => { await heartbeat(screen); await manifest(screen); await proofs(screen, 50, true) }), ...drivers.map(driver => points(driver, 200, true)), staffReads(Date.now() + 10_000)])
report(`reconnection storm, finished in ${Math.round((Date.now() - started) / 1000)}s`)

// --- 3. bulk publish of one new campaign to the whole fleet while screens keep reporting
const extra = await prisma.campaign.create({ data: { name: `Load ${run} bulk`, status: 'ACTIVE', creatives: { create: { name: 'main', type: 'IMAGE', status: 'APPROVED' } } } })
const bulkStarted = Date.now()
const job = await enqueuePublish(prisma, { campaignId: extra.id, search: `Load ${run}` })
deadline = Date.now() + 30_000
await Promise.all([runPublishJobs(prisma).then(() => console.log(`bulk publish of ${job.total} screens took ${Date.now() - bulkStarted}ms`)), every(screens, 15_000, deadline, async s => { await heartbeat(s); await manifest(s) }), staffReads(deadline)])
report('bulk publish under load')

// --- integrity: everything sent is stored exactly once and was acknowledged
const storedProofs = await prisma.proofOfPlay.count({ where: { displayId: { in: screens.map(s => s.id) } } })
const storedPoints = await prisma.dutyLocationEvent.count({ where: { dutySessionId: { in: drivers.map(d => d.session) } } })
console.log(`\nproofs: sent ${sentProofs.size}, acknowledged ${ackedProofs.size}, stored ${storedProofs}`)
console.log(`points: sent ${sentPoints.size}, acknowledged ${ackedPoints.size}, stored ${storedPoints}`)
const intact = storedProofs === sentProofs.size && ackedProofs.size === sentProofs.size && storedPoints === sentPoints.size && ackedPoints.size === sentPoints.size
console.log(intact ? 'INTEGRITY OK' : 'INTEGRITY MISMATCH')
await prisma.$disconnect()
process.exit(intact ? 0 : 1)
