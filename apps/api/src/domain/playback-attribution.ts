import type { PrismaClient } from '@prisma/client'

/**
 * Which driver, duty session and ride a verified play belongs to. For reporting only.
 *
 * It is worked out from the times on record whenever it is read and is never stored: a proof uploaded days late, or a
 * ride cancelled afterwards, is right on the next read. In particular it is never written to `ProofOfPlay.rideId`,
 * which pays drivers for advertising time; compensation must not read this module.
 */
export type Attribution = { driverId: string | null; shiftId: string | null; dutySessionId: string | null; rideId: string | null; reason: 'RIDE' | 'NO_RIDE' | 'RIDE_CANCELLED' | 'RIDE_AMBIGUOUS' | 'NO_DRIVER' | 'DRIVER_AMBIGUOUS' | 'PLAY_NOT_VERIFIED' }
export type Play = { displayId: string; playbackStartedAt: Date; status: string; playbackCompleted: boolean; timingVerified: boolean }
type Period = { id: string; driverId: string; startedAt: Date | null; endedAt: Date | null }
export type Records = { shifts: Array<Period & { displayId: string }>; duties: Array<Period & { displayId: string | null }>; rides: Array<Period & { displayId: string | null; cancelled: boolean }> }

/** The play's start decides: a play that runs on past the end of a ride still belongs to the ride it began in. */
const covers = (period: Period, at: Date) => period.startedAt !== null && period.startedAt <= at && (period.endedAt === null || period.endedAt > at)

export function attribute(play: Play, records: Records): Attribution {
  const nothing = { driverId: null, shiftId: null, dutySessionId: null, rideId: null }
  // An offline play whose time could not be established may have happened in any ride.
  if (play.status !== 'VALID' || !play.playbackCompleted || !play.timingVerified) return { ...nothing, reason: 'PLAY_NOT_VERIFIED' }
  const at = play.playbackStartedAt
  const shifts = records.shifts.filter(shift => shift.displayId === play.displayId && covers(shift, at))
  if (shifts.length !== 1) return { ...nothing, reason: shifts.length ? 'DRIVER_AMBIGUOUS' : 'NO_DRIVER' }
  const { driverId, id: shiftId } = shifts[0]!
  const duties = records.duties.filter(duty => duty.driverId === driverId && (duty.displayId === null || duty.displayId === play.displayId) && covers(duty, at))
  const who = { driverId, shiftId, dutySessionId: duties.length === 1 ? duties[0]!.id : null }
  // A ride of an earlier driver that was never closed is not this driver's ride.
  const rides = records.rides.filter(ride => ride.displayId === play.displayId && ride.driverId === driverId && covers(ride, at))
  const open = rides.filter(ride => !ride.cancelled)
  if (open.length === 1) return { ...who, rideId: open[0]!.id, reason: 'RIDE' }
  return { ...who, rideId: null, reason: open.length ? 'RIDE_AMBIGUOUS' : rides.length ? 'RIDE_CANCELLED' : 'NO_RIDE' }
}

/** Attributes a page of plays with three reads. */
export async function attributePlays(db: PrismaClient, plays: Play[]): Promise<Attribution[]> {
  if (!plays.length) return []
  const times = plays.map(play => +play.playbackStartedAt)
  const from = new Date(Math.min(...times)), to = new Date(Math.max(...times))
  const displayId = { in: [...new Set(plays.map(play => play.displayId))] }
  const during = { startedAt: { lte: to }, OR: [{ endedAt: null }, { endedAt: { gt: from } }] }
  const period = { id: true, driverId: true, displayId: true, startedAt: true, endedAt: true } as const
  const [shifts, rides] = await Promise.all([
    db.driverShift.findMany({ where: { displayId, ...during }, select: period }),
    db.ride.findMany({ where: { displayId, startedAt: { lte: to }, OR: [{ completedAt: null }, { completedAt: { gt: from } }] }, select: { id: true, driverId: true, displayId: true, startedAt: true, completedAt: true, state: true, events: { where: { eventType: 'RIDE_CANCELLED' }, select: { id: true }, take: 1 } } }),
  ])
  const duties = await db.dutySession.findMany({ where: { driverId: { in: [...new Set(shifts.map(shift => shift.driverId))] }, ...during }, select: period })
  const records: Records = { shifts, duties, rides: rides.map(({ state, events, completedAt, ...ride }) => ({ ...ride, endedAt: completedAt, cancelled: state === 'CANCELLED' || events.length > 0 })) }
  return plays.map(play => attribute(play, records))
}
