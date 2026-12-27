/**
 * Synthetic fleet workload against a locally running API, using the screen player's real timings:
 * heartbeat and command poll every 90 s, manifest check every 180 s, one proof upload per playback
 * (10 s), at most 50 proofs per request, 15 s request timeout, proof retries backing off from 30 s.
 *
 * Run it through scripts/run-load.sh, which starts the API and proves it is the one under test.
 */
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { prisma } from '../src/prisma.js'
import { hashSecret, issueTokens } from '../src/http.js'
import { CONSENT_DOCUMENTS, CONSENT_PURPOSES } from '../src/domain/consent-documents.js'
import { consentHash } from '../src/domain/driver-consent.js'
import { enqueuePublish, runPublishJobs } from '../src/domain/campaign-publish-job.js'
import { applyCampaignScreens } from '../src/domain/campaign-publish.js'

if (!/@127\.0\.0\.1:\d+\/\w*load\w*/.test(process.env.DATABASE_URL ?? '')) throw new Error('Use a local database with "load" in its name')
const API = process.env.API!, API_PID = Number(process.env.API_PID), OUT = process.env.OUT!
const SCREENS = Number(process.env.SCREENS ?? 100), STEADY = Number(process.env.STEADY ?? 240), BACKLOG = Number(process.env.BACKLOG ?? 200)
const ITEMS = 8, run = randomUUID().slice(0, 8)
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

// ---------------------------------------------------------------- measurement
let timings = new Map<string, number[]>(), errors = new Map<string, number>(), aborted = 0, expected = 0
/** What the workload reads from a response. */
type Reply = { status?: number; items?: Array<{ campaignId: string }>; acceptedEventIds?: string[]; acceptedIds?: string[] }
type Play = { eventId: string; [field: string]: unknown }
async function call(kind: string, path: string, token: string, options: { body?: unknown; abortAfter?: number; allow?: number[] } = {}): Promise<Reply | null> {
  const started = performance.now()
  const timeout = AbortSignal.timeout(options.abortAfter ? Math.ceil(options.abortAfter) : (kind.startsWith('admin') ? 30_000 : 15_000))
  try {
    const response = await fetch(API + path, { method: options.body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, ...(options.body ? { 'content-type': 'application/json' } : {}) }, body: options.body ? JSON.stringify(options.body) : undefined, signal: timeout })
    const text = await response.text()
    ;(timings.get(kind) ?? timings.set(kind, []).get(kind)!).push(performance.now() - started)
    if (options.allow?.includes(response.status)) { expected++; return { status: response.status } }
    if (!response.ok) { const key = `${kind} ${response.status} ${text.slice(0, 120)}`; errors.set(key, (errors.get(key) ?? 0) + 1); return null }
    return JSON.parse(text).data
  } catch (error) {
    if (options.abortAfter) { aborted++; return null }
    const key = `${kind} ${(error as Error).name} ${(error as { cause?: { code?: string } }).cause?.code ?? ''}`
    errors.set(key, (errors.get(key) ?? 0) + 1)
    return null
  }
}

type Sample = { mainThread: number; cpu: number; rss: number; dbActive: number; dbTotal: number; pgCpu: number }
let samples: Sample[] = [], pgCpu = 0, sampling = true
const ticks = (file = `/proc/${API_PID}/stat`) => { const fields = readFileSync(file, 'utf8').split(') ')[1]!.split(' '); return Number(fields[11]) + Number(fields[12]) }
async function sample() {
  const main = `/proc/${API_PID}/task/${API_PID}/stat`
  let before = ticks(), at = performance.now(), mainBefore = ticks(main)
  while (sampling) {
    await sleep(1000)
    const now = ticks(), time = performance.now(), mainNow = ticks(main)
    const [db] = await prisma.$queryRaw<Array<{ active: number; total: number }>>`SELECT count(*) FILTER (WHERE state = 'active')::int AS active, count(*)::int AS total FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'api'`
    const rss = Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${API_PID}/status`, 'utf8'))![1]) / 1024
    // Linux counts 100 ticks a second, so ticks per second is percent of one core.
    samples.push({ mainThread: (mainNow - mainBefore) / ((time - at) / 1000), cpu: (now - before) / ((time - at) / 1000), rss, dbActive: db!.active, dbTotal: db!.total, pgCpu })
    before = now; at = time; mainBefore = mainNow
  }
}
async function samplePostgres() {
  while (sampling) {
    await new Promise<void>(resolve => execFile('docker', ['stats', '--no-stream', '--format', '{{.CPUPerc}}', process.env.PG_CONTAINER!], (_error, out) => { pgCpu = Number.parseFloat(out) || 0; resolve() }))
    await sleep(2000)
  }
}

// Connections the kernel dropped because a listen queue was full (machine-wide counter).
const overflows = () => { const [names, values] = readFileSync('/proc/net/netstat', 'utf8').split('\n').filter(line => line.startsWith('TcpExt:')).map(line => line.split(' ')); return Number(values![names!.indexOf('ListenOverflows')]) }
let overflowsBefore = overflows()
const results: { [key: string]: unknown; phases: Record<string, unknown> } = { commit: process.env.COMMIT, screens: SCREENS, phases: {} }
function report(phase: string, seconds: number, extra: Record<string, unknown> = {}) {
  const share = (values: number[], at: number) => Math.round(values[Math.min(values.length - 1, Math.floor(values.length * at))]!)
  const latency = Object.fromEntries([...timings].sort().map(([kind, values]) => { values.sort((a, b) => a - b); return [kind, { n: values.length, rps: +(values.length / seconds).toFixed(1), p50: share(values, 0.5), p95: share(values, 0.95), p99: share(values, 0.99), max: share(values, 1) }] }))
  const stat = (key: keyof Sample) => samples.length ? { avg: Math.round(samples.reduce((sum, item) => sum + item[key], 0) / samples.length), max: Math.round(Math.max(...samples.map(item => item[key]))) } : null
  const listenOverflows = overflows() - overflowsBefore; overflowsBefore += listenOverflows
  results.phases[phase] = { listenOverflows, apiMainThreadPercent: stat('mainThread'), seconds: Math.round(seconds), latency, errors: Object.fromEntries(errors), abortedOnPurpose: aborted, refusedAsExpected: expected, apiCpuPercent: stat('cpu'), apiRssMb: stat('rss'), dbConnectionsActive: stat('dbActive'), dbConnectionsOpen: stat('dbTotal'), postgresCpuPercent: stat('pgCpu'), ...extra }
  console.log(`\n== ${phase} (${Math.round(seconds)}s) ${JSON.stringify(extra)}`)
  for (const [kind, value] of Object.entries(latency)) console.log(`  ${kind.padEnd(14)} n=${value.n} rps=${value.rps} p50=${value.p50} p95=${value.p95} p99=${value.p99} max=${value.max}`)
  console.log(`  api cpu ${JSON.stringify(stat('cpu'))} rss ${JSON.stringify(stat('rss'))} db active ${JSON.stringify(stat('dbActive'))} open ${JSON.stringify(stat('dbTotal'))} pg cpu ${JSON.stringify(stat('pgCpu'))}`)
  console.log(`  listen overflows ${listenOverflows} api main thread ${JSON.stringify(stat('mainThread'))}`)
  console.log(errors.size ? [...errors].map(([key, count]) => `  ERROR x${count}: ${key}`).join('\n') : '  no unexplained errors')
  timings = new Map(); errors = new Map(); samples = []; aborted = 0; expected = 0
  writeFileSync(OUT, JSON.stringify(results, null, 2))
}

// ---------------------------------------------------------------- data
async function campaign(name: string) {
  return prisma.campaign.create({ data: { name: `Load ${run} ${name}`, status: 'ACTIVE', commercialFundingStatus: 'INTERNAL_TEST', startsAt: new Date(Date.now() - 86_400_000), endsAt: new Date(Date.now() + 7 * 86_400_000), creatives: { create: { name: `${name} creative`, type: 'IMAGE', status: 'APPROVED', asset: { create: { url: `https://media.example.test/${run}/${name}.jpg`, checksum: 'a'.repeat(64), mimeType: 'image/jpeg', sizeBytes: 400_000, width: 1920, height: 1080, durationSeconds: 10 } } } } }, include: { creatives: true } })
}
const campaigns = await Promise.all(Array.from({ length: ITEMS }, (_, index) => campaign(`base${index}`)))
const screens = Array.from({ length: SCREENS }, (_, index) => ({ id: randomUUID(), token: `load-${run}-${index}`, pending: [] as Play[] }))
type Screen = (typeof screens)[number]
await prisma.display.createMany({ data: screens.map((screen, index) => ({ id: screen.id, deviceId: `load-${run}-${index}`, name: `Load ${run} ${String(index).padStart(5, '0')}`, deviceTokenHash: hashSecret(screen.token), state: 'ONLINE', pairingStatus: 'PAIRED', supportsDeliveryQuota: true })) })
await prisma.displayCampaignAssignment.createMany({ data: screens.flatMap(screen => campaigns.map(item => ({ campaignId: item.id, displayId: screen.id, offlinePlaysAuthorized: null, unlimitedOfflineAuthorized: true }))) })
const drivers: Array<{ token: string; session: string }> = []
for (let index = 0; index < SCREENS; index++) {
  const user = await prisma.user.create({ data: { email: `load-${run}-${index}@example.test`, role: 'DRIVER', accountStatus: 'ACTIVE', driver: { create: { onboardingStatus: 'APPROVED' } } }, include: { driver: true } })
  const driverId = user.driver!.id
  await prisma.driverConsentEvent.createMany({ data: CONSENT_PURPOSES.map(purpose => ({ driverId, purpose, action: 'GRANTED', version: CONSENT_DOCUMENTS[purpose].version, locale: 'en', contentHash: consentHash(purpose, 'en'), source: 'DRIVER_APP', createdAt: new Date(Date.now() - 7_200_000) })) })
  const session = await prisma.dutySession.create({ data: { driverId, status: 'ACTIVE', startedAt: new Date(Date.now() - 3_600_000) } })
  drivers.push({ token: (await issueTokens(user.id, 'DRIVER', driverId)).accessToken, session: session.id })
}
const staff = await prisma.user.create({ data: { email: `load-admin-${run}@example.test`, role: 'ADMIN', accountStatus: 'ACTIVE' } })
const admin = (await issueTokens(staff.id, 'ADMIN', undefined, { mfaVerifiedAt: new Date() })).accessToken
const first = await call('manifest', '/api/device/manifest', screens[0]!.token)
if (first?.items?.length !== ITEMS) throw new Error(`Manifest should carry ${ITEMS} items, got ${JSON.stringify(first)?.slice(0, 600)}`)
results.manifestBytes = JSON.stringify(first).length
timings = new Map()
console.log(`seeded ${SCREENS} screens, ${SCREENS} drivers, ${ITEMS} campaigns each; manifest ${results.manifestBytes} bytes`)

// ---------------------------------------------------------------- player behaviour
const sent = new Set<string>(), acked = new Set<string>(), sentPoints = new Set<string>(), ackedPoints = new Set<string>()
function play(screen: Screen, secondsAgo = 0) {
  const item = campaigns[sent.size % ITEMS]!, eventId = randomUUID(), end = Date.now() - secondsAgo * 1000
  sent.add(eventId)
  screen.pending.push({ eventId, campaignId: item.id, creativeId: item.creatives[0]!.id, slot: 'MAIN', deliveryGrantId: `${item.id}:${screen.id}`, deliveryQuotaRevision: 1, startedAt: new Date(end - 10_000).toISOString(), endedAt: new Date(end).toISOString(), expectedDuration: 10, actualDuration: 10, playbackCompleted: true, timingVerified: true, manifestVersion: 1, playerVersion: '1.2.0' })
}
const send = (screen: Screen, events: Play[], abortAfter?: number) => call('proofs', '/api/device/proof-of-play', screen.token, { body: { events }, abortAfter })
/** One sync worker run: the oldest 50, removed only when the server names them. */
async function upload(screen: Screen, abortAfter?: number): Promise<boolean> {
  const batch = screen.pending.slice(0, 50)
  if (!batch.length) return true
  const data = await send(screen, batch, abortAfter)
  if (!data) return false
  for (const id of data.acceptedEventIds!) acked.add(id)
  screen.pending = screen.pending.filter(event => !acked.has(event.eventId))
  return true
}
const drain = async (screen: Screen) => { let failures = 0; while (screen.pending.length && failures < 3) failures = await upload(screen) ? 0 : failures + 1 }
const heartbeat = (screen: Screen) => call('heartbeat', '/api/device/heartbeat', screen.token, { body: { screenId: screen.id, deviceId: screen.token, status: 'PLAYING', screenState: 'PLAYING', playbackState: 'PLAYING', manifestVersion: 1, appVersion: '1.2.0', androidVersion: '13', manufacturer: 'load', model: 'synthetic', networkType: 'CELLULAR', networkConnected: true, storageFree: 8_000_000_000, storageTotal: 32_000_000_000, currentCampaignId: campaigns[0]!.id, currentCreativeId: campaigns[0]!.creatives[0]!.id, playbackStartedAt: new Date().toISOString(), playbackPositionMs: 3000, expectedDurationMs: 10_000, supportsDeliveryQuota: true, supportsLiveLayout: true, supportsSponsoredSlot: true, latitude: 12.9 + Math.random() / 10, longitude: 77.5 + Math.random() / 10, accuracyMeters: 10, speedMps: 4, headingDegrees: 90, locationOccurredAt: new Date().toISOString(), timestamp: new Date().toISOString() } })
const manifest = (screen: Screen) => call('manifest', '/api/device/manifest', screen.token)
const commands = (screen: Screen) => call('commands', '/api/device/commands', screen.token)
async function points(driver: (typeof drivers)[number], count: number) {
  const batch = Array.from({ length: count }, (_, index) => { const id = randomUUID(); sentPoints.add(id); return { id, timestamp: new Date(Date.now() - (count - index) * 1000).toISOString(), latitude: 12.97, longitude: 77.59, accuracy: 8, speed: 4, bearing: 90 } })
  // The app keeps what was not acknowledged and sends it again.
  for (let attempt = 0; attempt < 5; attempt++) {
    const data = await call('gps', `/api/driver/duty-sessions/${driver.session}/locations`, driver.token, { body: { points: batch } })
    if (data) { for (const id of data.acceptedIds!) ackedPoints.add(id); return }
    await sleep(5000 * 2 ** attempt)
  }
}
async function every<T>(actors: T[], periodMs: number, deadline: number, task: (actor: T) => Promise<unknown>) {
  await Promise.all(actors.map(async actor => {
    for (let at = Date.now() + Math.random() * periodMs; at < deadline; at += periodMs) {
      await sleep(Math.max(0, at - Date.now()))
      await task(actor)
    }
  }))
}
/** Five staff dashboards, each reloading fleet, drivers, overview and map every five seconds. */
const dashboard = (deadline: number) => every([0, 1, 2, 3, 4], 5000, deadline, () => Promise.all([call('admin:fleet', '/api/admin/displays', admin), call('admin:drivers', '/api/admin/drivers', admin), call('admin:overview', '/api/admin/overview', admin), call('admin:map', '/api/admin/displays/live-map', admin)]))
/** The fleet as it normally behaves. GPS is uploaded every 60 s, far more often than the app's 15 minutes. */
const fleet = (deadline: number) => [
  every(screens, 90_000, deadline, heartbeat), every(screens, 90_000, deadline, commands), every(screens, 180_000, deadline, manifest),
  every(screens, 10_000, deadline, async screen => { play(screen); await upload(screen) }),
  every(drivers, 60_000, deadline, driver => points(driver, 2)),
]

const sampler = [sample(), samplePostgres()]
const timed = async (work: () => Promise<unknown>) => { const at = Date.now(); await work(); return (Date.now() - at) / 1000 }

// 1. steady traffic
report('steady', await timed(() => { const deadline = Date.now() + STEADY * 1000; return Promise.all([...fleet(deadline), dashboard(deadline)]) }))

// 2. an outage ends: every screen and driver returns at once with a backlog
for (const screen of screens) for (let index = 0; index < BACKLOG; index++) play(screen, (BACKLOG - index) * 10)
const storm = await timed(() => Promise.all([
  ...screens.map(async screen => {
    await sleep(Math.random() * 2000)
    await Promise.all([heartbeat(screen), manifest(screen), commands(screen)])
    let failures = 0
    while (screen.pending.length && failures <= 4) {
      const ok = await upload(screen)
      failures = ok ? 0 : failures + 1
      // The next batch follows the next playback; a failure backs off as WorkManager does.
      if (screen.pending.length) await sleep(ok ? 10_000 : 30_000 * 2 ** (failures - 1))
    }
  }),
  ...drivers.map(async driver => { await sleep(Math.random() * 2000); await points(driver, 30) }),
]))
report('reconnect_storm', storm, { backlogProofsPerScreen: BACKLOG, recoverySeconds: Math.round(storm), stillPending: screens.reduce((sum, screen) => sum + screen.pending.length, 0) })

if (!process.env.ONLY_STORM) {
// 3. duplicates and interrupted requests: each batch is sent twice at once and again later; a third give up early first
report('duplicates_and_interruptions', await timed(() => Promise.all(screens.map(async screen => {
  await sleep(Math.random() * 10_000)
  for (let index = 0; index < 20; index++) play(screen, (20 - index) * 10)
  const batch = screen.pending.slice()
  if (Math.random() < 0.34) await send(screen, batch, 5 + Math.random() * 100)
  for (const data of await Promise.all([send(screen, batch), send(screen, batch)])) for (const id of data?.acceptedEventIds ?? []) acked.add(id)
  for (const id of (await send(screen, batch))?.acceptedEventIds ?? []) acked.add(id)
  screen.pending = batch.filter(event => !acked.has(event.eventId))
  await drain(screen)
}))))

// 4. publishing while the fleet and the dashboard are busy
const chosen = screens.filter((_, index) => index % Math.max(1, Math.floor(SCREENS / 20)) === 0).slice(0, 20)
const selective = await campaign('selective'), bulk = await campaign('bulk')
const publishing: Record<string, number> = {}
const published = await timed(async () => {
  const deadline = Date.now() + 60_000
  await Promise.all([...fleet(deadline), dashboard(deadline), (async () => {
    await sleep(5000)
    let at = Date.now()
    await prisma.$transaction(tx => applyCampaignScreens(tx, { campaignId: selective.id, addScreenIds: chosen.map(screen => screen.id), activating: true, live: true, contentChanged: true }), { timeout: 60_000 })
    Object.assign(publishing, { selectiveScreens: chosen.length, selectiveMs: Date.now() - at })
    at = Date.now()
    const job = await enqueuePublish(prisma, { campaignId: bulk.id, search: `Load ${run}` })
    await runPublishJobs(prisma)
    while ((await prisma.campaignPublishJob.findUniqueOrThrow({ where: { id: job.id } })).status !== 'DONE') await sleep(200)
    Object.assign(publishing, { bulkScreens: job.total, bulkMs: Date.now() - at })
  })()])
})
report('publishing_under_load', published, { publishing })

// Who may show the new campaign: exactly the screens it was published to.
const chosenIds = new Set(chosen.map(screen => screen.id))
let unauthorized = 0, missing = 0
for (let at = 0; at < screens.length; at += 25) await Promise.all(screens.slice(at, at + 25).map(async screen => {
  const ids = new Set((await manifest(screen))?.items?.map(item => item.campaignId) ?? [])
  if (!chosenIds.has(screen.id) && ids.has(selective.id)) unauthorized++
  if (chosenIds.has(screen.id) && !ids.has(selective.id)) missing++
  if (!ids.has(bulk.id)) missing++
}))
// A screen that was not selected cannot report a play of it either (skipped when every screen was chosen).
const outsider = screens.find(screen => !chosenIds.has(screen.id))
const forged = outsider && await call('proofs', '/api/device/proof-of-play', outsider.token, { body: { events: [{ eventId: randomUUID(), campaignId: selective.id, creativeId: selective.creatives[0]!.id, deliveryGrantId: `${selective.id}:${outsider.id}`, deliveryQuotaRevision: 1, expectedDuration: 10, actualDuration: 10, playbackCompleted: true }] }, allow: [403] })
report('delivery_authorization', 1, { unauthorizedManifests: unauthorized, missingFromManifests: missing, forgedProofStatus: forged ? forged.status ?? 'ACCEPTED' : 'not applicable' })

// 5. how much it can take: single-proof uploads and heartbeats, as fast as N callers can go
for (const callers of [10, 25, 50, 100]) {
  const deadline = Date.now() + 15_000
  report(`throughput_${callers}_callers`, await timed(() => Promise.all(Array.from({ length: callers }, async (_, index) => {
    for (let turn = index; Date.now() < deadline; turn += callers) {
      const screen = screens[turn % screens.length]!
      // Alternate blocks, so callers and screens do not fall into step.
      if (Math.random() < 0.5) await heartbeat(screen)
      else { play(screen); await upload(screen) }
    }
  }))))
}
await Promise.all(screens.map(drain))
report('final_drain', 1)

}

// ---------------------------------------------------------------- reconciliation
sampling = false; await Promise.all(sampler)
const ids = screens.map(screen => screen.id)
const stored = await prisma.proofOfPlay.findMany({ where: { displayId: { in: ids } }, select: { proofId: true, actualDuration: true, status: true } })
const storedIds = new Set(stored.map(row => row.proofId))
// Counted in slices: one query cannot carry this many ids.
const generated = [...sent]
let playbackEventsFromProofs = 0
for (let at = 0; at < generated.length; at += 10_000) playbackEventsFromProofs += await prisma.playbackEvent.count({ where: { eventId: { in: generated.slice(at, at + 10_000) } } })
results.reconciliation = {
  proofsGenerated: sent.size, proofsAcknowledged: acked.size, proofsStored: stored.length,
  missingProofs: [...sent].filter(id => !storedIds.has(id)).length,
  acknowledgedButNotStored: [...acked].filter(id => !storedIds.has(id)).length,
  duplicateProofRows: stored.length - storedIds.size,
  unexpectedProofRows: stored.filter(row => !sent.has(row.proofId)).length,
  notValid: stored.filter(row => row.status !== 'VALID').length,
  secondsGenerated: sent.size * 10, secondsStored: stored.reduce((sum, row) => sum + (row.actualDuration ?? 0), 0),
  playbackEventsFromProofs,
  pointsGenerated: sentPoints.size, pointsAcknowledged: ackedPoints.size,
  pointsStored: await prisma.dutyLocationEvent.count({ where: { dutySessionId: { in: drivers.map(driver => driver.session) } } }),
  earningEntries: await prisma.earningEntry.count(),
}
console.log('\n== reconciliation', JSON.stringify(results.reconciliation, null, 2))
writeFileSync(OUT, JSON.stringify(results, null, 2))
await prisma.$disconnect()
process.exit(0)
