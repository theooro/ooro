/**
 * Proof history: hourly and daily totals, checksummed archives in a private bucket, restore, and the
 * removal of archived playback telemetry.
 *
 * Earnings, ledgers and audit logs are never deleted. Archived proofs and the playback events that
 * duplicate them are removed only when a retention period is configured and deletion is switched on,
 * and removed proofs stay counted in ProofRollup and recognisable by ArchivedProofKey.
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
  return { days, deleteEvents: env.OORO_PRUNE_PLAYBACK_EVENTS === 'true', deleteProofs: env.OORO_PRUNE_PROOFS === 'true' }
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

/** A fingerprint small enough to keep for every proof ever removed. */
export const proofKey = (proofId: string) => createHash('md5').update(proofId).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')

/** Put back whatever an archive holds that the database no longer does. Existing rows are left alone. */
export async function restoreArchive(db: PrismaClient, store: ArchiveStore, id: string) {
  const lines = await verifyArchive(db, store, id)
  const rows = (kind: Line['kind']) => lines.filter(line => line.kind === kind).map(line => line.row)
  return db.$transaction(async tx => {
    const back = await tx.proofOfPlay.createManyAndReturn({ data: rows('proof') as Prisma.ProofOfPlayCreateManyInput[], skipDuplicates: true, select: { proofId: true } })
    const events = await tx.playbackEvent.createMany({ data: rows('event') as Prisma.PlaybackEventCreateManyInput[], skipDuplicates: true })
    // A row that had been rolled up leaves the rollup as it returns, so no report counts it twice.
    await tx.$executeRaw`WITH forgotten AS (DELETE FROM "ArchivedProofKey" WHERE "key" = ANY(${back.map(row => proofKey(row.proofId))}::uuid[]) RETURNING "key"),
      returned AS (SELECT p.* FROM "ProofOfPlay" p WHERE p."proofId" = ANY(${back.map(row => row.proofId)}) AND md5(p."proofId")::uuid IN (SELECT "key" FROM forgotten)),
      totals AS (SELECT date_trunc('day', "playbackStartedAt") AS day, "displayId", coalesce("campaignId", '') AS campaign, coalesce("creativeId", '') AS creative, "status", "playbackCompleted" AS completed, count(*)::int AS plays, coalesce(sum("actualDuration"), 0) AS seconds FROM returned GROUP BY 1, 2, 3, 4, 5, 6)
      UPDATE "ProofRollup" r SET "plays" = r."plays" - t.plays, "actualSeconds" = r."actualSeconds" - t.seconds FROM totals t
      WHERE r."day" = t.day AND r."displayId" = t."displayId" AND r."campaignId" = t.campaign AND r."creativeId" = t.creative AND r."status" = t."status" AND r."completed" = t.completed`
    await tx.proofRollup.deleteMany({ where: { plays: { lte: 0 } } })
    if (back.length) await tx.proofArchive.update({ where: { id }, data: { proofsPruned: 0, proofsPrunedAt: null } })
    return { proofs: back.length, events: events.count }
  }, { timeout: 120_000 })
}

/**
 * Remove proofs held in this archive, once it is older than the retention period. The same statement
 * adds them to the rollup that reports read and keeps each one's fingerprint.
 */
export async function pruneArchivedProofs(db: PrismaClient, store: ArchiveStore, id: string, policy: ReturnType<typeof retentionPolicy>, now = new Date()) {
  const archive = await db.proofArchive.findUniqueOrThrow({ where: { id } })
  if (archive.day.getTime() + DAY > now.getTime() - policy.days * DAY) return { eligible: 0, deleted: 0 }
  const lines = await verifyArchive(db, store, id)
  const archived = lines.filter(line => line.kind === 'proof').map(line => line.row as { id: string; rideId: string | null })
  // A ride with an incentive still to be paid keeps its evidence.
  const unsettled = await db.earningEntry.findMany({ where: { rideId: { in: [...new Set(archived.flatMap(row => row.rideId ? [row.rideId] : []))] }, type: { in: ['AD_INCENTIVE', 'OORO_FUNDED_INCENTIVE', 'AD_EARNING'] }, status: { in: ['PENDING', 'VERIFIED'] } }, select: { rideId: true } })
  const held = new Set(unsettled.map(entry => entry.rideId))
  const ids = archived.filter(row => !row.rideId || !held.has(row.rideId)).map(row => row.id)
  if (!policy.deleteProofs) return { eligible: ids.length, deleted: 0 }
  const deleted = await db.$transaction(async tx => {
    const [{ gone }] = await tx.$queryRaw<Array<{ gone: number }>>`WITH removed AS (DELETE FROM "ProofOfPlay" WHERE id = ANY(${ids}::uuid[]) RETURNING *),
      keys AS (INSERT INTO "ArchivedProofKey" ("key") SELECT md5("proofId")::uuid FROM removed ON CONFLICT DO NOTHING RETURNING 1),
      rolled AS (INSERT INTO "ProofRollup" ("day", "displayId", "campaignId", "creativeId", "status", "completed", "plays", "actualSeconds", "lastStartedAt", "lastEndedAt")
        SELECT date_trunc('day', "playbackStartedAt"), "displayId", coalesce("campaignId", ''), coalesce("creativeId", ''), "status", "playbackCompleted", count(*), coalesce(sum("actualDuration"), 0), max("playbackStartedAt"), max("playbackEndedAt") FROM removed GROUP BY 1, 2, 3, 4, 5, 6
        ON CONFLICT ("day", "displayId", "campaignId", "creativeId", "status", "completed") DO UPDATE SET "plays" = "ProofRollup"."plays" + excluded."plays", "actualSeconds" = "ProofRollup"."actualSeconds" + excluded."actualSeconds",
          "lastStartedAt" = greatest("ProofRollup"."lastStartedAt", excluded."lastStartedAt"), "lastEndedAt" = greatest("ProofRollup"."lastEndedAt", excluded."lastEndedAt") RETURNING 1)
      SELECT count(*)::int AS gone FROM removed`
    if (gone) await tx.proofArchive.update({ where: { id }, data: { proofsPrunedAt: new Date(), proofsPruned: { increment: gone } } })
    return gone
  }, { timeout: 120_000 })
  return { eligible: ids.length, deleted }
}

/** Every removed proof must be in exactly one rollup and have exactly one fingerprint. */
export async function reconcileArchives(db: PrismaClient) {
  const [pruned, rolled, keys] = [await db.proofArchive.aggregate({ _sum: { proofsPruned: true } }), await db.proofRollup.aggregate({ _sum: { plays: true } }), await db.archivedProofKey.count()]
  const counts = { pruned: pruned._sum.proofsPruned ?? 0, rolledUp: rolled._sum.plays ?? 0, keys }
  return counts.pruned === counts.rolledUp && counts.rolledUp === counts.keys ? { balanced: true } : { balanced: false, ...counts }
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
