/**
 * Run by hand; nothing schedules it.
 *   retention.mts archive            aggregate, archive and verify every day older than the retention period
 *   retention.mts prune              report what could be removed (deletes only with OORO_PRUNE_PLAYBACK_EVENTS=true,
 *                                    and proofs only with OORO_PRUNE_PROOFS=true)
 *   retention.mts reconcile          check removed proofs against the rollup and fingerprints
 *   retention.mts restore YYYY-MM-DD put a day's archived rows back
 */
import { prisma } from '../src/prisma.js'
import { s3ArchiveStore } from '../src/archive-store.js'
import { aggregateDay, archiveDay, pruneArchivedEvents, pruneArchivedProofs, reconcileArchives, restoreArchive, retentionPolicy, utcDay, verifyArchive } from '../src/domain/proof-retention.js'

const [command, argument] = process.argv.slice(2)
const policy = retentionPolicy(process.env), store = s3ArchiveStore(process.env)

if (command === 'archive') {
  const cutoff = utcDay(new Date(Date.now() - policy.days * 86_400_000))
  const days = await prisma.$queryRaw<Array<{ day: Date }>>`SELECT DISTINCT "playbackStartedAt"::date AS day FROM "ProofOfPlay" WHERE "playbackStartedAt" < ${cutoff} ORDER BY 1`
  for (const { day } of days) {
    await aggregateDay(prisma, day)
    const parts = await archiveDay(prisma, store, day)
    for (const archive of await prisma.proofArchive.findMany({ where: { day, verifiedAt: null } })) await verifyArchive(prisma, store, archive.id)
    console.log(day.toISOString().slice(0, 10), `${parts.length} new objects`)
  }
} else if (command === 'prune') {
  const events = { eligible: 0, deleted: 0 }, proofs = { eligible: 0, deleted: 0 }
  const add = (total: typeof events, result: typeof events) => { total.eligible += result.eligible; total.deleted += result.deleted }
  // Events first: an archive's events are only removed while its proofs are still there to match.
  for (const archive of await prisma.proofArchive.findMany({ where: { verifiedAt: { not: null } }, orderBy: { day: 'asc' } })) {
    if (!archive.eventsPrunedAt) add(events, await pruneArchivedEvents(prisma, store, archive.id, policy))
    add(proofs, await pruneArchivedProofs(prisma, store, archive.id, policy))
  }
  console.log({ events: { ...events, deletion: policy.deleteEvents ? 'on' : 'off' }, proofs: { ...proofs, deletion: policy.deleteProofs ? 'on' : 'off' } })
} else if (command === 'reconcile') {
  const result = await reconcileArchives(prisma)
  console.log(result)
  if (!result.balanced) process.exitCode = 1
} else if (command === 'restore' && argument) {
  for (const archive of await prisma.proofArchive.findMany({ where: { day: new Date(`${argument}T00:00:00Z`) }, orderBy: [{ revision: 'asc' }, { part: 'asc' }] })) console.log(archive.objectKey, await restoreArchive(prisma, store, archive.id))
} else {
  console.error('archive | prune | reconcile | restore YYYY-MM-DD')
  process.exitCode = 1
}
await prisma.$disconnect()
