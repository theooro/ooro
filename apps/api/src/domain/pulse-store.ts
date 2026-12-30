import type { Prisma, PrismaClient, PulseSession } from '@prisma/client'
import { lockDriver } from './driver-consent.js'
import { aggregatePulse, PULSE_ALGORITHM, pulseConfig, type PulseWindow } from './pulse.js'

const DAY = 86_400_000

/**
 * The server's record of when one assignment was in force: the duty session, narrowed to the screen
 * shift if there is one. Without a shift, time the driver spent on any shift belongs elsewhere.
 */
export async function assignmentWindow(
  db: Prisma.TransactionClient,
  duty: { driverId: string; startedAt: Date; endedAt: Date | null },
  shift: { startedAt: Date; endedAt: Date | null } | null,
): Promise<PulseWindow> {
  const ends = [duty.endedAt, shift?.endedAt].filter((value): value is Date => Boolean(value))
  const end = ends.length ? new Date(Math.min(...ends.map(Number))) : null
  if (shift) return { start: new Date(Math.max(+duty.startedAt, +shift.startedAt)), end, excluded: [] }
  const shifts = await db.driverShift.findMany({
    where: { driverId: duty.driverId, ...(duty.endedAt ? { startedAt: { lt: duty.endedAt } } : {}), OR: [{ endedAt: null }, { endedAt: { gt: duty.startedAt } }] },
    select: { startedAt: true, endedAt: true },
  })
  const far = new Date(8.64e15)
  return { start: duty.startedAt, end, excluded: shifts.map(row => [row.startedAt, row.endedAt ?? far]) }
}

/** Rebuild one session's summary from its samples. Safe to run any number of times. */
export async function recomputePulse(db: PrismaClient, session: Pick<PulseSession, 'id' | 'driverId'>, now = new Date()) {
  await db.$transaction(async tx => {
    // Serialised with ingestion and withdrawal, so a deleted or half-written session is never summarised.
    await lockDriver(tx, session.driverId)
    const current = await tx.pulseSession.findUnique({ where: { id: session.id }, include: { dutySession: true } })
    // Once samples have been purged the stored summary is all there is.
    if (!current || current.samplesPurgedAt) return
    const shift = current.shiftId ? await tx.driverShift.findUnique({ where: { id: current.shiftId } }) : null
    const window = await assignmentWindow(tx, current.dutySession, shift)
    const samples = await tx.pulseSample.findMany({ where: { sessionId: current.id, source: current.source } })
    const figures = { ...aggregatePulse(samples, window, pulseConfig()), algorithmVersion: PULSE_ALGORITHM, computedAt: now, final: window.end !== null }
    // One PulseSession already fixes driver, source, duty, assignment and effective time window.
    // Its sessionId is therefore the complete summary identity; source is deliberately not duplicated
    // on the summary row and needs no second unique constraint or data migration.
    await tx.pulseTripSummary.upsert({ where: { sessionId: current.id }, create: { sessionId: current.id, ...figures }, update: figures })
    await tx.pulseSession.update({ where: { id: current.id }, data: { dirty: false } })
  }, { timeout: 30_000 })
}

/** Summaries that are behind: new data, or an assignment that has ended since. */
export async function sweepPulse(db: PrismaClient, limit = 50) {
  const due = await db.$queryRaw<Array<{ id: string; driverId: string }>>`
    SELECT s.id, s."driverId" FROM "PulseSession" s
    JOIN "DutySession" d ON d.id = s."dutySessionId"
    LEFT JOIN "DriverShift" h ON h.id = s."shiftId"
    LEFT JOIN "PulseTripSummary" t ON t."sessionId" = s.id
    WHERE s."samplesPurgedAt" IS NULL AND (s.dirty OR (t.final = false AND (d."endedAt" IS NOT NULL OR h."endedAt" IS NOT NULL)))
    ORDER BY t."computedAt" NULLS FIRST LIMIT ${limit}`
  for (const session of due) await recomputePulse(db, session)
  return due.length
}

/** Delete what has outlived its retention period. Summaries are completed before their samples go. */
export async function purgePulse(db: PrismaClient, now = new Date()) {
  const config = pulseConfig()
  const sampleCutoff = new Date(+now - config.sampleRetentionDays * DAY)
  const summaryCutoff = new Date(+now - config.summaryRetentionDays * DAY)
  const ageing = await db.pulseSession.findMany({ where: { samplesPurgedAt: null, samples: { some: { observedAt: { lt: sampleCutoff } } } }, select: { id: true, driverId: true } })
  for (const session of ageing) {
    await recomputePulse(db, session, now)
    await db.pulseSession.updateMany({ where: { id: session.id }, data: { samplesPurgedAt: now, dirty: false } })
  }
  return db.$transaction(async tx => {
    const samples = (await tx.pulseSample.deleteMany({ where: { observedAt: { lt: sampleCutoff } } })).count
    const batches = (await tx.pulseBatch.deleteMany({ where: { receivedAt: { lt: sampleCutoff } } })).count
    const sessions = (await tx.pulseSession.deleteMany({ where: { startedAt: { lt: summaryCutoff } } })).count
    if (samples || batches || sessions) await tx.auditLog.create({ data: { action: 'PULSE_RETENTION_PURGED', entityType: 'PulseRetention', entityId: 'pulse', after: { samples, batches, sessions, sampleRetentionDays: config.sampleRetentionDays, summaryRetentionDays: config.summaryRetentionDays } } })
    return { samples, batches, sessions }
  }, { timeout: 60_000 })
}
