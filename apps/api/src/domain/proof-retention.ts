/**
 * Proof history: hourly and daily totals, checksummed archives in a private bucket, restore, and the
 * removal of archived playback telemetry.
 *
 * Proofs, earnings, ledgers and audit logs are never deleted here: proofs are billing evidence and the
 * reports count them directly. The only rows removed are playback events that duplicate an archived
 * proof, and only when a retention period is configured and deletion is switched on.
 */
import { createHash } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { PrismaClient, Prisma } from '@prisma/client'

export type ArchiveStore = { put(key: string, body: Buffer): Promise<void>; get(key: string): Promise<Buffer> }
export const MIN_RETENTION_DAYS = 30
const DAY = 86_400_000
const PART = 20_000

export function retentionPolicy(env: Record<string, string | undefined>) {
  const days = Number(env.OORO_PROOF_RETENTION_DAYS)
  if (!Number.isInteger(days) || days < MIN_RETENTION_DAYS) throw new Error(`OORO_PROOF_RETENTION_DAYS must be a whole number of at least ${MIN_RETENTION_DAYS}`)
  return { days, deleteEvents: env.OORO_PRUNE_PLAYBACK_EVENTS === 'true' }
}

export const utcDay = (date: Date) => new Date(Math.floor(date.getTime() / DAY) * DAY)
const window = (day: Date) => ({ gte: utcDay(day), lt: new Date(utcDay(day).getTime() + DAY) })
const sha = (body: Buffer) => createHash('sha256').update(body).digest('hex')

/** Recompute one day's totals from the proofs. Safe to repeat. */
export async function aggregateDay(db: PrismaClient, day: Date) {
  const { gte, lt } = window(day)
  await db.$transaction([
    db.proofHourlyAggregate.deleteMany({ where: { hour: { gte, lt } } }),
    db.$executeRaw`INSERT INTO "ProofHourlyAggregate" ("hour", "displayId", "campaignId", "creativeId", "status", "plays", "completed", "actualSeconds")
      SELECT date_trunc('hour', "playbackStartedAt"), "displayId", coalesce("campaignId", ''), coalesce("creativeId", ''), "status",
             count(*), count(*) FILTER (WHERE "playbackCompleted"), coalesce(sum("actualDuration"), 0)
      FROM "ProofOfPlay" WHERE "playbackStartedAt" >= ${gte} AND "playbackStartedAt" < ${lt} GROUP BY 1, 2, 3, 4, 5`,
  ])
}

type Line = { kind: 'proof' | 'event'; row: Record<string, unknown> }
const read = (body: Buffer) => gunzipSync(body).toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as Line)

/** Write a day's proofs and their playback events as new archive objects, unless the latest revision already holds them all. */
export async function archiveDay(db: PrismaClient, store: ArchiveStore, day: Date) {
  const where = { playbackStartedAt: window(day) }
  const total = await db.proofOfPlay.count({ where })
  if (!total) return []
  const latest = await db.proofArchive.findFirst({ where: { day: utcDay(day) }, orderBy: { revision: 'desc' } })
  if (latest) {
    const held = await db.proofArchive.aggregate({ where: { day: utcDay(day), revision: latest.revision }, _sum: { proofCount: true } })
    if (held._sum.proofCount === total) return []
  }
  const revision = (latest?.revision ?? 0) + 1
  const parts: Prisma.ProofArchiveCreateManyInput[] = []
  let cursor: string | undefined
  for (let part = 0; ; part++) {
    const proofs = await db.proofOfPlay.findMany({ where, orderBy: { id: 'asc' }, take: PART, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) })
    if (!proofs.length) break
    cursor = proofs.at(-1)!.id
    const events = await db.playbackEvent.findMany({ where: { eventId: { in: proofs.map(proof => proof.proofId) } } })
    const lines: Line[] = [...proofs.map(row => ({ kind: 'proof' as const, row })), ...events.map(row => ({ kind: 'event' as const, row }))]
    const body = gzipSync(lines.map(line => JSON.stringify(line)).join('\n'))
    const digest = sha(body), name = utcDay(day).toISOString().slice(0, 10)
    const objectKey = `proofs/${name}/r${revision}-${String(part).padStart(4, '0')}-${digest.slice(0, 16)}.ndjson.gz`
    await store.put(objectKey, body)
    parts.push({ day: utcDay(day), revision, part, objectKey, sha256: digest, bytes: body.length, proofCount: proofs.length, eventCount: events.length, actualSeconds: BigInt(proofs.reduce((sum, proof) => sum + (proof.actualDuration ?? 0), 0)) })
  }
  // The manifest appears only once every object of the revision is written.
  await db.proofArchive.createMany({ data: parts })
  return parts
}

/** Read an archive object back and prove it is the one recorded. */
export async function verifyArchive(db: PrismaClient, store: ArchiveStore, id: string) {
  const archive = await db.proofArchive.findUniqueOrThrow({ where: { id } })
  const body = await store.get(archive.objectKey)
  if (sha(body) !== archive.sha256) throw new Error(`Checksum differs for ${archive.objectKey}`)
  const lines = read(body)
  const proofs = lines.filter(line => line.kind === 'proof'), events = lines.length - proofs.length
  const seconds = BigInt(proofs.reduce((sum, line) => sum + Number(line.row.actualDuration ?? 0), 0))
  if (proofs.length !== archive.proofCount || events !== archive.eventCount || seconds !== archive.actualSeconds) throw new Error(`Contents differ from the manifest for ${archive.objectKey}`)
  await db.proofArchive.update({ where: { id }, data: { verifiedAt: new Date() } })
  return lines
}

/** Put back whatever an archive holds that the database no longer does. Existing rows are left alone. */
export async function restoreArchive(db: PrismaClient, store: ArchiveStore, id: string) {
  const lines = await verifyArchive(db, store, id)
  const rows = (kind: Line['kind']) => lines.filter(line => line.kind === kind).map(line => line.row)
  const proofs = await db.proofOfPlay.createMany({ data: rows('proof') as Prisma.ProofOfPlayCreateManyInput[], skipDuplicates: true })
  const events = await db.playbackEvent.createMany({ data: rows('event') as Prisma.PlaybackEventCreateManyInput[], skipDuplicates: true })
  return { proofs: proofs.count, events: events.count }
}

/** Remove completed-playback events already held in this archive, once it is older than the retention period. */
export async function pruneArchivedEvents(db: PrismaClient, store: ArchiveStore, id: string, policy: ReturnType<typeof retentionPolicy>, now = new Date()) {
  const archive = await db.proofArchive.findUniqueOrThrow({ where: { id } })
  if (archive.day.getTime() + DAY > now.getTime() - policy.days * DAY) return { eligible: 0, deleted: 0 }
  // Read the object again immediately before deleting: a stale "verified" stamp is not enough.
  const lines = await verifyArchive(db, store, id)
  // Failures stay: delivery reports count them and no proof repeats them.
  const ids = lines.filter(line => line.kind === 'event' && line.row.eventType === 'CREATIVE_COMPLETED').map(line => String(line.row.id))
  if (!policy.deleteEvents) return { eligible: ids.length, deleted: 0 }
  const { count } = await db.playbackEvent.deleteMany({ where: { id: { in: ids } } })
  await db.proofArchive.update({ where: { id }, data: { eventsPrunedAt: new Date(), eventsPruned: { increment: count } } })
  return { eligible: ids.length, deleted: count }
}
