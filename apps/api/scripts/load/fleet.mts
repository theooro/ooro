/**
 * Screens and drivers that behave like the apps: heartbeat and command poll every 90 s, manifest every
 * 180 s, one play every 10 s with its upload, at most 50 proofs a request, and after an outage either
 * the released player's behaviour or the jittered one.
 */
import { randomUUID } from 'node:crypto'
import { prisma } from '../../src/prisma.js'
import { hashSecret, issueTokens } from '../../src/http.js'
import { CONSENT_DOCUMENTS, CONSENT_PURPOSES } from '../../src/domain/consent-documents.js'
import { consentHash } from '../../src/domain/driver-consent.js'
import { call, count, sleep } from './lib.mjs'

export const ITEMS = 8
export type Model = 'jittered' | 'released'
type Play = { eventId: string; [field: string]: unknown }
export type Screen = { id: string; token: string; name: string; pending: Play[]; offline: boolean; uploading: boolean; failures: number; synced: boolean }
export type Driver = { id: string; token: string; session: string; offline: boolean }
export const sent = new Set<string>(), acked = new Set<string>(), sentPoints = new Set<string>(), ackedPoints = new Set<string>()
export let campaigns: Array<{ id: string; creativeId: string }> = []

export async function makeCampaign(run: string, name: string, status = 'ACTIVE') {
  const campaign = await prisma.campaign.create({ data: { name: `Load ${run} ${name}`, status, commercialFundingStatus: 'INTERNAL_TEST', startsAt: new Date(Date.now() - 86_400_000), endsAt: new Date(Date.now() + 7 * 86_400_000), creatives: { create: { name: `${name} creative`, type: 'IMAGE', status: 'APPROVED', asset: { create: { url: `https://media.example.test/${run}/${name}.jpg`, checksum: 'a'.repeat(64), mimeType: 'image/jpeg', sizeBytes: 400_000, width: 1920, height: 1080, durationSeconds: 10 } } } } }, include: { creatives: true } })
  return { id: campaign.id, creativeId: campaign.creatives[0]!.id }
}

export async function seedDriver(email: string) {
  const user = await prisma.user.create({ data: { email, role: 'DRIVER', accountStatus: 'ACTIVE', driver: { create: { onboardingStatus: 'APPROVED' } } }, include: { driver: true } })
  const id = user.driver!.id
  await prisma.driverConsentEvent.createMany({ data: CONSENT_PURPOSES.map(purpose => ({ driverId: id, purpose, action: 'GRANTED', version: CONSENT_DOCUMENTS[purpose].version, locale: 'en', contentHash: consentHash(purpose, 'en'), source: 'DRIVER_APP', createdAt: new Date(Date.now() - 7_200_000) })) })
  return { id, userId: user.id, token: (await issueTokens(user.id, 'DRIVER', id)).accessToken }
}

export async function seedFleet(run: string, size: number) {
  campaigns = await Promise.all(Array.from({ length: ITEMS }, (_, index) => makeCampaign(run, `base${index}`)))
  // The name carries the groups a publish can select with one search: every screen is in "all".
  const screens: Screen[] = Array.from({ length: size }, (_, index) => ({ id: randomUUID(), token: `load-${run}-${index}`, name: `Load ${String(index).padStart(5, '0')}${index < 100 ? ` g100-${run}` : ''}${index < 500 ? ` g500-${run}` : ''} all-${run}`, pending: [], offline: false, uploading: false, failures: 0, synced: true }))
  await prisma.display.createMany({ data: screens.map((screen, index) => ({ id: screen.id, deviceId: `load-${run}-${index}`, name: screen.name, deviceTokenHash: hashSecret(screen.token), state: 'ONLINE', pairingStatus: 'PAIRED', supportsDeliveryQuota: true })) })
  await prisma.displayCampaignAssignment.createMany({ data: screens.flatMap(screen => campaigns.map(item => ({ campaignId: item.id, displayId: screen.id, offlinePlaysAuthorized: null, unlimitedOfflineAuthorized: true }))) })
  // The fleet has been running this campaign for a day, so queued plays from the last hour were authorized.
  await prisma.$executeRaw`UPDATE "DeliveryAuthorization" SET "validFrom" = "validFrom" - interval '1 day' WHERE "campaignId" = ANY(${campaigns.map(item => item.id)}::uuid[])`
  const drivers: Driver[] = []
  for (let index = 0; index < size; index++) {
    const driver = await seedDriver(`load-${run}-${index}@example.test`)
    const session = await prisma.dutySession.create({ data: { driverId: driver.id, status: 'ACTIVE', startedAt: new Date(Date.now() - 3_600_000) } })
    drivers.push({ id: driver.id, token: driver.token, session: session.id, offline: false })
  }
  return { screens, drivers }
}

// ---------------------------------------------------------------- what a screen does
export function play(screen: Screen, secondsAgo = 0) {
  const item = campaigns[sent.size % ITEMS]!, eventId = randomUUID(), end = Date.now() - secondsAgo * 1000
  sent.add(eventId)
  screen.pending.push({ eventId, campaignId: item.id, creativeId: item.creativeId, slot: 'MAIN', deliveryGrantId: `${item.id}:${screen.id}`, deliveryQuotaRevision: 1, startedAt: new Date(end - 10_000).toISOString(), endedAt: new Date(end).toISOString(), expectedDuration: 10, actualDuration: 10, playbackCompleted: true, timingVerified: true, manifestVersion: 1, playerVersion: '1.2.0' })
}
export async function send(screen: Screen, events: Play[], abortAfter?: number) {
  const reply = await call<{ acceptedEventIds: string[] }>('proofs', '/api/device/proof-of-play', screen.token, { body: { events }, abortAfter })
  for (const id of reply.data?.acceptedEventIds ?? []) acked.add(id)
  screen.pending = screen.pending.filter(event => !acked.has(event.eventId))
  return reply
}
/** One run of the upload worker. There is never more than one per screen. */
export async function upload(screen: Screen, model: Model): Promise<boolean> {
  if (screen.uploading || screen.offline || !screen.pending.length) return true
  screen.uploading = true
  try {
    let busy = 0
    for (let batches = 0; batches < (model === 'jittered' ? 10 : 1) && screen.pending.length;) {
      const reply = await send(screen, screen.pending.slice(0, 50))
      if (reply.ok) { batches++; if (model === 'jittered' && screen.pending.length && batches < 10) await sleep(500 + Math.random() * 1500); continue }
      if (model === 'jittered' && reply.status === 503 && reply.retryAfter && ++busy <= 6) { await sleep(reply.retryAfter * 1000 + Math.random() * 2000); continue }
      return false
    }
    return true
  } finally { screen.uploading = false }
}
/** Retries as WorkManager does: the released player waits 30 s doubling; the new one 10 s doubling, plus jitter. */
export async function uploadUntilEmpty(screen: Screen, model: Model) {
  let failures = 0
  while (screen.pending.length && failures <= 5) {
    if (screen.uploading) { await sleep(1000); continue }
    if (await upload(screen, model)) { failures = 0; if (screen.pending.length > 1) await sleep(model === 'jittered' ? 1000 : 10_000); else break }
    else { failures++; await sleep(model === 'jittered' ? 10_000 * 2 ** (failures - 1) + Math.random() * 5000 : 30_000 * 2 ** (failures - 1)) }
  }
}
export const heartbeat = (screen: Screen) => call('heartbeat', '/api/device/heartbeat', screen.token, { body: { screenId: screen.id, deviceId: screen.token, status: 'PLAYING', screenState: 'PLAYING', playbackState: 'PLAYING', manifestVersion: 1, appVersion: '1.2.0', androidVersion: '13', manufacturer: 'load', model: 'synthetic', networkType: 'CELLULAR', networkConnected: true, storageFree: 8_000_000_000, storageTotal: 32_000_000_000, currentCampaignId: campaigns[0]!.id, currentCreativeId: campaigns[0]!.creativeId, playbackStartedAt: new Date().toISOString(), playbackPositionMs: 3000, expectedDurationMs: 10_000, supportsDeliveryQuota: true, supportsLiveLayout: true, supportsSponsoredSlot: true, latitude: 12.9 + Math.random() / 10, longitude: 77.5 + Math.random() / 10, accuracyMeters: 10, speedMps: 4, headingDegrees: 90, locationOccurredAt: new Date().toISOString(), timestamp: new Date().toISOString() } })
export const manifest = (screen: Screen) => call<{ items: Array<{ campaignId: string }> }>('manifest', '/api/device/manifest', screen.token)
/** Poll, then acknowledge each command, as the player does. */
export async function commands(screen: Screen) {
  const reply = await call<Array<{ id: string }>>('commands', '/api/device/commands', screen.token)
  for (const command of reply.data ?? []) if ((await call('command ack', `/api/device/commands/${command.id}/ack`, screen.token, { body: { status: 'SUCCEEDED' }, expect: [409] })).ok) count('commands acknowledged')
  return reply
}
export async function points(driver: Driver, size: number) {
  const batch = Array.from({ length: size }, (_, index) => { const id = randomUUID(); sentPoints.add(id); return { id, timestamp: new Date(Date.now() - (size - index) * 1000).toISOString(), latitude: 12.97, longitude: 77.59, accuracy: 8, speed: 4, bearing: 90 } })
  // The app keeps what was not acknowledged and sends it again.
  for (let attempt = 0; attempt < 8; attempt++) {
    const reply = await call<{ acceptedIds: string[] }>('gps', `/api/driver/duty-sessions/${driver.session}/locations`, driver.token, { body: { points: batch } })
    if (reply.ok) { for (const id of reply.data!.acceptedIds) ackedPoints.add(id); return }
    await sleep(Math.min(5000 * 2 ** attempt, 60_000))
  }
}

// ---------------------------------------------------------------- the running fleet
async function every(periodMs: number, running: () => boolean, task: () => Promise<unknown>) {
  const first = Date.now() + Math.random() * periodMs
  while (running() && Date.now() < first) await sleep(Math.min(500, first - Date.now()))
  while (running()) {
    const started = Date.now()
    await task()
    const next = started + periodMs
    while (running() && Date.now() < next) await sleep(Math.min(500, next - Date.now()))
  }
}
/** Retry a failed heartbeat as the player does: doubling to 30 s, drawn from the upper half. */
async function beat(screen: Screen, running: () => boolean) {
  if (screen.offline) return
  let attempt = 0
  while (running() && !screen.offline && !(await heartbeat(screen)).ok) {
    screen.synced = false
    const ceiling = Math.min(2 ** ++attempt, 30) * 1000
    await sleep(ceiling / 2 + Math.random() * ceiling / 2)
  }
  if (!screen.offline) screen.synced = true
}
export function runFleet(screens: Screen[], drivers: Driver[], model: Model) {
  let on = true
  const running = () => on
  const tasks: Array<Promise<unknown>> = []
  for (const screen of screens) tasks.push(
    every(90_000, running, () => beat(screen, running)),
    every(90_000, running, async () => { if (!screen.offline) await commands(screen) }),
    every(180_000, running, async () => { if (!screen.offline) await manifest(screen) }),
    // The play happens whether or not the network does.
    every(10_000, running, async () => { play(screen); void upload(screen, model) }),
  )
  // The app uploads GPS every 15 minutes; every 60 s is deliberately heavier.
  for (const driver of drivers) tasks.push(every(60_000, running, async () => { if (!driver.offline) await points(driver, 2) }))
  return async () => { on = false; await Promise.all(tasks) }
}

/**
 * The whole fleet loses the network and gets it back in the same instant. Times run from that instant,
 * jitter and waiting included.
 */
export async function reconnectStorm(screens: Screen[], drivers: Driver[], model: Model, backlog: number) {
  for (const screen of screens) screen.offline = true
  for (const driver of drivers) driver.offline = true
  await sleep(15_000)
  for (const screen of screens) for (let index = 0; index < backlog; index++) play(screen, (backlog - index) * 10)
  const restored = Date.now()
  const critical: number[] = [], drained: number[] = []
  for (const screen of screens) screen.offline = false
  await Promise.all([
    ...screens.map(async screen => {
      await Promise.all([
        (async () => {
          await sleep(Math.random() * (model === 'jittered' ? 10_000 : 2000))
          for (let attempt = 1; attempt <= 12; attempt++) {
            const replies = await Promise.all([heartbeat(screen), manifest(screen), commands(screen)])
            if (replies.every(reply => reply.ok)) { critical.push(Date.now() - restored); return }
            const ceiling = Math.min(2 ** attempt, 30) * 1000
            await sleep(ceiling / 2 + Math.random() * ceiling / 2)
          }
        })(),
        (async () => {
          await sleep(model === 'jittered' ? 10_000 + Math.random() * 20_000 : Math.random() * 2000)
          await uploadUntilEmpty(screen, model)
          if (screen.pending.length <= 1) drained.push(Date.now() - restored)
        })(),
      ])
    }),
    // The driver app is unchanged: its queued points go as soon as the network returns.
    ...drivers.map(async driver => { await sleep(Math.random() * 2000); driver.offline = false; await points(driver, 30) }),
  ])
  const last = (values: number[]) => values.length ? Math.round(Math.max(...values) / 100) / 10 : null
  return { model, backlogPerScreen: backlog, criticalSyncSeconds: last(critical), recoverySeconds: last(drained), screensNeverSynced: screens.length - critical.length, screensNeverDrained: screens.length - drained.length }
}
