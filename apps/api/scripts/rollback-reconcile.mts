/**
 * After returning from an earlier release:
 *   rollback-reconcile.mts <when the earlier release started, ISO>          report only
 *   rollback-reconcile.mts <when the earlier release started, ISO> --apply  withdraw uncovered plays and pay by plan
 */
import { prisma } from '../src/prisma.js'
import { reconcileRollback } from '../src/domain/rollback-reconcile.js'

const [since, flag] = process.argv.slice(2)
const from = new Date(since ?? '')
if (Number.isNaN(from.getTime())) { console.error('rollback-reconcile.mts <ISO time> [--apply]'); process.exitCode = 1 }
else console.log({ since: from.toISOString(), applied: flag === '--apply', ...await reconcileRollback(prisma, from, flag === '--apply') })
await prisma.$disconnect()
