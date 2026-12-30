// Synthetic fleet load test against a running API and a disposable database.
//   DATABASE_URL=…/ooro_test_load API_URL=http://127.0.0.1:3191 node scripts/load/fleet-load.mjs 500
// The numbers describe the machine it runs on, not any other server.
import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { performance } from 'node:perf_hooks'

const require = createRequire(new URL('../../apps/api/package.json', import.meta.url))
const { PrismaClient } = require('@prisma/client')
const { applyCampaignScreens } = await import('../../apps/api/dist/domain/campaign-publish.js')
const { enqueuePublish, runPublishJobs } = await import('../../apps/api/dist/domain/campaign-publish-job.js')

const url = process.env.DATABASE_URL ?? ''
if (!/@127\.0\.0\.1:\d+\/ooro_test_load/.test(url)) throw new Error('Refusing to seed anything but a local ooro_test_load database')
const api = process.env.API_URL ?? 'http://127.0.0.1:3191'
const size = Number(process.argv[2] ?? 500)
const campaignCount = Number(process.env.CAMPAIGNS ?? 5)
const concurrency = Number(process.env.CONCURRENCY ?? 50)
const prisma = new PrismaClient()
const run = randomUUID().slice(0, 8)
const chunks = (items, n = 2000) => Array.from({ length: Math.ceil(items.length / n) }, (_, i) => items.slice(i * n, i * n + n))
const timed = async work => { const start = performance.now(); const value = await work(); return [Math.round(performance.now() - start), value] }

async function load(label, items, work) {
  const times = []; const failures = new Map(); let next = 0
  const start = performance.now()
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < items.length) {
      const item = items[next++]; const began = performance.now()
      try { const response = await work(item); await response.arrayBuffer(); if (!response.ok) failures.set(response.status, (failures.get(response.status) ?? 0) + 1) }
      catch (error) { failures.set(error.cause?.code ?? error.name, (failures.get(error.cause?.code ?? error.name) ?? 0) + 1) }
      times.push(performance.now() - began)
    }
  }))
  times.sort((a, b) => a - b)
  const at = p => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * p))] ?? 0)
  console.log(JSON.stringify({ size, step: label, requests: items.length, perSecond: Math.round(items.length / ((performance.now() - start) / 1000)), p50: at(0.5), p95: at(0.95), p99: at(0.99), failures: Object.fromEntries(failures) }))
}

const screens = Array.from({ length: size }, (_, i) => ({ id: randomUUID(), token: `load-${run}-${i}`, i }))
for (const part of chunks(screens)) await prisma.display.createMany({ data: part.map(s => ({ id: s.id, deviceId: `load-${run}-${s.i}`, name: `Load ${run} ${s.i}`, state: 'ONLINE', pairingStatus: 'PAIRED', supportsDeliveryQuota: true, appVersion: '1.4.0', lastHeartbeatAt: new Date(), deviceTokenHash: createHash('sha256').update(s.token).digest('hex') })) })

const campaigns = []
for (let c = 0; c < campaignCount; c++) campaigns.push(await prisma.campaign.create({ data: { name: `Load ${run} ${c}`, status: 'ACTIVE', commercialFundingStatus: 'INTERNAL_TEST', creatives: { create: { name: 'ad', type: 'IMAGE', status: 'APPROVED', durationSeconds: 10, asset: { create: { url: `/uploads/load-${c}.png`, storageKey: `load-${c}`, checksum: 'a'.repeat(64), active: true } } } } } }))

// Publish every campaign to the whole fleet the way an operator would: a background job, then a status change.
const request = [], batches = [], activation = []
let publishError = null
for (const campaign of campaigns) {
  try {
    await prisma.campaign.update({ where: { id: campaign.id }, data: { status: 'APPROVED' } })
    request.push((await timed(() => enqueuePublish(prisma, { campaignId: campaign.id, search: `Load ${run}` })))[0])
    batches.push((await timed(() => runPublishJobs(prisma)))[0])
    const current = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })
    activation.push((await timed(() => prisma.$transaction(async tx => { await applyCampaignScreens(tx, { campaignId: campaign.id, expectedUpdatedAt: current.updatedAt, activating: true, live: true, contentChanged: true, status: 'ACTIVE' }); await tx.campaign.update({ where: { id: campaign.id }, data: { status: 'ACTIVE' } }) })))[0])
  } catch (error) { publishError = String(error.message).replace(/\s+/g, ' ').slice(-200); break }
}
console.log(JSON.stringify({ size, step: 'publish-one-campaign-to-all', requestMs: request, workerMs: batches, activateMs: activation, error: publishError }))
if (process.env.PUBLISH_ONLY) { await prisma.$disconnect(); process.exit(0) }
const auth = s => ({ authorization: `Bearer ${s.token}` })
const sample = screens.slice(0, Math.min(size, Number(process.env.SAMPLE ?? 1000)))
await load('manifest (every screen reconnecting at once)', screens, s => fetch(`${api}/api/device/manifest`, { headers: auth(s), signal: AbortSignal.timeout(30_000) }))
await load('heartbeat', sample, s => fetch(`${api}/api/device/heartbeat`, { method: 'POST', headers: { ...auth(s), 'content-type': 'application/json' }, body: JSON.stringify({ appVersion: '1.4.0', supportsDeliveryQuota: true, networkConnected: true, manifestVersion: 1 }), signal: AbortSignal.timeout(30_000) }))
await load('heartbeat (second round)', sample, s => fetch(`${api}/api/device/heartbeat`, { method: 'POST', headers: { ...auth(s), 'content-type': 'application/json' }, body: JSON.stringify({ appVersion: '1.4.0', supportsDeliveryQuota: true, networkConnected: true, manifestVersion: 1 }), signal: AbortSignal.timeout(30_000) }))

// Each screen uploads a batch of completed plays, as it does after a spell offline.
const batch = Number(process.env.PROOF_BATCH ?? 50)
const uploads = sample.slice(0, Math.min(sample.length, 200))
const assignments = await prisma.displayCampaignAssignment.findMany({ where: { campaignId: campaigns[0].id, displayId: { in: uploads.map(s => s.id) } } })
const revision = new Map(assignments.map(a => [a.displayId, a.offlineQuotaRevision]))
const creative = await prisma.creative.findFirstOrThrow({ where: { campaignId: campaigns[0].id }, include: { asset: true } })
const events = s => Array.from({ length: batch }, () => ({ eventId: randomUUID(), campaignId: campaigns[0].id, creativeId: creative.id, assetId: creative.asset.id, scheduleItemId: creative.id, deliveryGrantId: `${campaigns[0].id}:${s.id}`, deliveryQuotaRevision: revision.get(s.id), startedAt: new Date(Date.now() - 10_000).toISOString(), endedAt: new Date().toISOString(), expectedDuration: 10, actualDuration: 10, playbackCompleted: true }))
const began = Date.now()
await load(`proof upload (${batch} plays per request)`, uploads, s => fetch(`${api}/api/device/proof-of-play`, { method: 'POST', headers: { ...auth(s), 'content-type': 'application/json' }, body: JSON.stringify({ events: events(s) }), signal: AbortSignal.timeout(60_000) }))
const stored = await prisma.proofOfPlay.count({ where: { campaignId: campaigns[0].id } })
console.log(JSON.stringify({ size, step: 'proofs stored', stored, sent: uploads.length * batch, perSecond: Math.round(stored / ((Date.now() - began) / 1000)) }))

const [counts] = await prisma.$queryRaw`SELECT (SELECT count(*) FROM "DisplayCommand")::int AS commands, (SELECT count(*) FROM "DisplayCampaignAssignment")::int AS assignments, (SELECT count(*) FROM "DisplayHeartbeat")::int AS heartbeats, pg_database_size(current_database())::bigint::text AS bytes`
console.log(JSON.stringify({ size, step: 'database', ...counts }))
await prisma.$disconnect()
