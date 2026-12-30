/**
 * Release workload: a fleet behaving like the apps, against an API (and web app) this process starts
 * and can restart. Run it through scripts/run-load.sh.
 *
 * PHASES: steady,storm,publish,money,throughput,restart,soak   STORM_MODELS: released,jittered
 */
import { randomUUID } from 'node:crypto'
import { prisma } from '../src/prisma.js'
import { issueTokens } from '../src/http.js'
import { call, check, outage, report, results, save, sleep, startApi, startSampling, startWeb, stopApi, stopSampling, stopWeb } from './load/lib.mjs'
import { ITEMS, ackedPoints, acked, heartbeat, manifest, play, reconnectStorm, runFleet, seedFleet, send, sent, sentPoints, upload, uploadUntilEmpty, type Model } from './load/fleet.mjs'
import { adminSession, publishing } from './load/publish.mjs'
import { money } from './load/money.mjs'

if (!/@127\.0\.0\.1:\d+\/\w*load\w*/.test(process.env.DATABASE_URL ?? '')) throw new Error('Use a local database with "load" in its name')
const env = (name: string, fallback: number) => Number(process.env[name] ?? fallback)
const SCREENS = env('SCREENS', 100), STEADY = env('STEADY', 240), BACKLOG = env('BACKLOG', 200), RIDES = env('RIDES', 100), WALLET_SCREENS = env('WALLET_SCREENS', 20)
const SOAK = env('SOAK', 3600), STORM_EVERY = env('STORM_EVERY', 900), RESTART_EVERY = env('RESTART_EVERY', 1500), WINDOW = env('WINDOW', 600)
const phases = new Set((process.env.PHASES ?? 'steady,storm,publish,money,restart,throughput').split(','))
const models = (process.env.STORM_MODELS ?? 'released,jittered').split(',') as Model[]
const run = randomUUID().slice(0, 8)
Object.assign(results, { commit: process.env.COMMIT, screens: SCREENS, apiProcesses: Number(process.env.OORO_API_PROCESSES ?? 1), through: process.env.API_URL ?? 'direct', addedLatencyMs: env('LATENCY_MS', 0) })

await startApi()
if (phases.has('publish') || phases.has('money')) await startWeb()
startSampling()
const timed = async <T,>(work: () => Promise<T>) => { const at = Date.now(); const value = await work(); return { value, seconds: (Date.now() - at) / 1000 } }

const { screens, drivers } = await seedFleet(run, SCREENS)
const first = await manifest(screens[0]!)
if (first.data?.items.length !== ITEMS) throw new Error(`Manifest should carry ${ITEMS} items, got ${JSON.stringify(first).slice(0, 600)}`)
const staff = await prisma.user.create({ data: { email: `load-admin-${run}@example.test`, role: 'ADMIN', accountStatus: 'ACTIVE' } })
const adminToken = (await issueTokens(staff.id, 'ADMIN', undefined, { mfaVerifiedAt: new Date() })).accessToken
await report('seed', 1, { manifestBytes: JSON.stringify(first.data).length })

/** Five staff dashboards, each reloading fleet, drivers, overview and map every five seconds. */
function dashboards() {
  let on = true
  const tasks = Array.from({ length: 5 }, async (_, index) => {
    await sleep(index * 1000)
    while (on) { await Promise.all([['admin:fleet', 'displays'], ['admin:drivers', 'drivers'], ['admin:overview', 'overview'], ['admin:map', 'displays/live-map']].map(([kind, path]) => call(kind!, `/api/admin/${path}`, adminToken))); await sleep(5000) }
  })
  return async () => { on = false; await Promise.all(tasks) }
}
/** Stop the API as a deployment would and start it again, and time how long the fleet is affected. */
async function restartApi() {
  const down = Date.now()
  outage.until = down + 600_000
  await stopApi()
  await startApi()
  const up = Date.now()
  // Callers that failed come back within their own backoff; failures after that are real.
  outage.until = up + 35_000
  return { downSeconds: (up - down) / 1000 }
}

// ---------------------------------------------------------------- phases
let stopFleet = runFleet(screens, drivers, 'jittered'), stopDashboards = dashboards()
const quiet = async () => { await stopFleet(); await stopDashboards() }
const busy = () => { stopFleet = runFleet(screens, drivers, 'jittered'); stopDashboards = dashboards() }

if (phases.has('steady')) { const { seconds } = await timed(() => sleep(STEADY * 1000)); await report('steady', seconds) }

if (phases.has('storm')) {
  await quiet()
  for (const model of models) {
    const { value, seconds } = await timed(() => reconnectStorm(screens, drivers, model, BACKLOG))
    await report(`storm_${model}`, seconds, value)
  }
  busy()
}

if (phases.has('publish')) {
  const admin = await adminSession(run)
  const { value, seconds } = await timed(() => publishing(run, admin, screens))
  await report('publishing_under_load', seconds, value)
}

if (phases.has('money')) {
  const { value, seconds } = await timed(() => money(run, RIDES, WALLET_SCREENS, true))
  await report('money_under_load', seconds, value)
}

if (phases.has('restart')) {
  const { value, seconds } = await timed(async () => {
    const restart = await restartApi()
    await sleep(60_000)
    return { ...restart, screensNotSynced: screens.filter(screen => !screen.synced).length }
  })
  check(value.screensNotSynced === 0, `${value.screensNotSynced} screens not back after a restart`)
  await report('api_restart', seconds, value)
}

if (phases.has('soak')) {
  const started = Date.now()
  let nextStorm = started + STORM_EVERY * 1000, nextRestart = started + RESTART_EVERY * 1000, windowAt = started, window = 0
  let storms: unknown[] = [], restarts: unknown[] = []
  while (Date.now() - started < SOAK * 1000) {
    await sleep(5000)
    if (Date.now() >= nextStorm) {
      await quiet()
      storms.push(await reconnectStorm(screens, drivers, 'jittered', BACKLOG))
      busy()
      nextStorm += STORM_EVERY * 1000
    }
    if (Date.now() >= nextRestart) { restarts.push(await restartApi()); nextRestart += RESTART_EVERY * 1000 }
    if (Date.now() - windowAt >= WINDOW * 1000 || Date.now() - started >= SOAK * 1000) {
      await report(`soak_${String(++window).padStart(3, '0')}`, (Date.now() - windowAt) / 1000, { storms, restarts, queuedOnScreens: screens.reduce((sum, screen) => sum + screen.pending.length, 0) })
      storms = []; restarts = []; windowAt = Date.now()
    }
  }
}

if (phases.has('throughput')) {
  await quiet()
  for (const callers of [10, 50, 100]) {
    const deadline = Date.now() + 15_000
    const { seconds } = await timed(() => Promise.all(Array.from({ length: callers }, async () => {
      while (Date.now() < deadline) {
        const screen = screens[Math.floor(Math.random() * screens.length)]!
        if (Math.random() < 0.5) await heartbeat(screen)
        else { play(screen); await upload(screen, 'jittered') }
      }
    })))
    await report(`throughput_${callers}_callers`, seconds)
  }
  busy()
}

// ---------------------------------------------------------------- duplicates, interruptions, drain, reconciliation
await quiet()
for (let at = 0; at < screens.length; at += 100) await Promise.all(screens.slice(at, at + 100).map(async screen => {
  await uploadUntilEmpty(screen, 'jittered')
  for (let index = 0; index < 20; index++) play(screen, (20 - index) * 10)
  const batch = screen.pending.slice()
  if (Math.random() < 0.34) await send(screen, batch, 5 + Math.random() * 100)
  await Promise.all([send(screen, batch), send(screen, batch)])
  await send(screen, batch)
  await uploadUntilEmpty(screen, 'jittered')
  for (let index = 0; index < 3 && screen.pending.length; index++) await upload(screen, 'jittered')
}))
await sleep(3000)
await report('duplicates_and_drain', 30)

const ids = screens.map(screen => screen.id)
// Counted in slices: holding every stored proof at once does not fit beside a large fleet.
const fleetProofs = { displayId: { in: ids } }
const generated = [...sent], acknowledged = [...acked]
let found = 0, ackedFound = 0, playbackEvents = 0
for (let at = 0; at < generated.length; at += 5_000) {
  found += await prisma.proofOfPlay.count({ where: { proofId: { in: generated.slice(at, at + 5_000) } } })
  playbackEvents += await prisma.playbackEvent.count({ where: { eventId: { in: generated.slice(at, at + 5_000) } } })
}
for (let at = 0; at < acknowledged.length; at += 5_000) ackedFound += await prisma.proofOfPlay.count({ where: { proofId: { in: acknowledged.slice(at, at + 5_000) } } })
const totals = await prisma.proofOfPlay.aggregate({ where: fleetProofs, _count: true, _sum: { actualDuration: true } })
const notValid = await prisma.proofOfPlay.count({ where: { ...fleetProofs, status: { not: 'VALID' } } })
const reconciliation = {
  proofsGenerated: sent.size, proofsAcknowledged: acked.size, proofsStored: totals._count,
  stillQueuedOnScreens: screens.reduce((sum, screen) => sum + screen.pending.length, 0),
  missingProofs: sent.size - found,
  acknowledgedButNotStored: acked.size - ackedFound,
  // proofId is unique in the database, so any surplus row is one that was never generated.
  unexpectedProofRows: totals._count - found,
  notValid,
  secondsGenerated: sent.size * 10, secondsStored: totals._sum.actualDuration ?? 0,
  playbackEventsFromProofs: playbackEvents,
  pointsGenerated: sentPoints.size, pointsAcknowledged: ackedPoints.size,
  pointsStored: await prisma.dutyLocationEvent.count({ where: { dutySessionId: { in: drivers.map(driver => driver.session) } } }),
}
results.reconciliation = reconciliation
console.log('\n== reconciliation', JSON.stringify(reconciliation, null, 2))
for (const key of ['missingProofs', 'acknowledgedButNotStored', 'unexpectedProofRows', 'notValid'] as const) check(reconciliation[key] === 0, `${key} = ${reconciliation[key]}`)
check(reconciliation.secondsGenerated === reconciliation.secondsStored, 'stored playback time differs from what was generated')
check(reconciliation.pointsAcknowledged === reconciliation.pointsStored && reconciliation.pointsGenerated === reconciliation.pointsStored, 'GPS points differ')
if (!results.problems.length) console.log('NO PROBLEMS FOUND BY THE HARNESS')
save()

stopSampling()
await stopWeb(); await stopApi()
await prisma.$disconnect()
process.exit(0)
