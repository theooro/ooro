import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { captureAllowed, onPhoneClock, phoneClockBeyondCorrection } from './driver-consent.js'

const point = z.object({ id: z.string().uuid().optional(), timestamp: z.coerce.date(), latitude: z.number().finite().min(-90).max(90), longitude: z.number().finite().min(-180).max(180), accuracy: z.number().finite().nonnegative().max(10000), speed: z.number().finite().nonnegative().optional(), bearing: z.number().finite().optional() })
export const dutyUploadBody = z.object({ points: z.array(z.unknown()).min(1).max(200) })
/** Allowance for the difference left after the clock correction, at each end of a session. */
const SLACK_MS = 60_000

export type Rejection = { id: string | null; reason: 'INVALID' | 'OUTSIDE_SESSION' | 'NOT_CONSENTED' }

/**
 * Every record is judged on its own and answered by id, so the phone can keep whatever was not taken.
 * A session that has ended still accepts what was captured while it ran: uploads are often late.
 */
export async function storeDutyPoints(db: Prisma.TransactionClient, session: { id: string; driverId: string; startedAt: Date; endedAt: Date | null }, points: unknown[], phoneNow: unknown, now = new Date()) {
  const allowed = await captureAllowed(db, session.driverId)
  // How far the server is ahead of this phone.
  const offset = onPhoneClock(0, phoneNow, +now) * -1
  const from = +session.startedAt - SLACK_MS
  const until = +(session.endedAt ?? now) + SLACK_MS
  const rejected: Rejection[] = []
  const rows: Prisma.DutyLocationEventCreateManyInput[] = []
  for (const raw of points) {
    const parsed = point.safeParse(raw)
    if (!parsed.success) {
      const id = (raw as { id?: unknown } | null)?.id
      rejected.push({ id: typeof id === 'string' ? id : null, reason: 'INVALID' })
      continue
    }
    const value = parsed.data
    const id = value.id ?? randomUUID()
    const at = +value.timestamp + offset
    // With a clock too far out to correct, leave the record unanswered so the phone sends it again.
    if (at < from || at > until) { if (!phoneClockBeyondCorrection(phoneNow, +now)) rejected.push({ id, reason: 'OUTSIDE_SESSION' }) }
    else if (!allowed(new Date(at))) rejected.push({ id, reason: 'NOT_CONSENTED' })
    else rows.push({ id, driverId: session.driverId, dutySessionId: session.id, occurredAt: value.timestamp, latitude: value.latitude, longitude: value.longitude, accuracy: value.accuracy, speed: value.speed, bearing: value.bearing })
  }
  const stored = rows.length ? await db.dutyLocationEvent.createMany({ data: rows, skipDuplicates: true }) : { count: 0 }
  // A record sent twice is acknowledged twice and stored once.
  return { accepted: stored.count, acceptedIds: rows.map(row => row.id!), rejected }
}
