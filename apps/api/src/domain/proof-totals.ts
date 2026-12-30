/**
 * Report figures that include proofs no longer held row by row: raw proofs plus the rollup of those
 * archived and removed. Every all-time count must come through here.
 */
import type { PrismaClient, Prisma } from '@prisma/client'

type Filter = { campaignId?: string | { in: string[] }; displayId?: string; status?: string | { in: string[] }; completed?: boolean }
const proofs = ({ completed, ...where }: Filter): Prisma.ProofOfPlayWhereInput => ({ ...where, ...(completed === undefined ? {} : { playbackCompleted: completed }) })

export async function playTotals(db: PrismaClient, filter: Filter) {
  const [held, rolled] = await Promise.all([
    db.proofOfPlay.aggregate({ where: proofs(filter), _count: { _all: true }, _sum: { actualDuration: true }, _max: { playbackEndedAt: true } }),
    db.proofRollup.aggregate({ where: filter, _sum: { plays: true, actualSeconds: true }, _max: { lastEndedAt: true } }),
  ])
  const times = [held._max.playbackEndedAt, rolled._max.lastEndedAt].filter((time): time is Date => !!time)
  return { plays: held._count._all + (rolled._sum.plays ?? 0), seconds: (held._sum.actualDuration ?? 0) + Number(rolled._sum.actualSeconds ?? 0), lastEndedAt: times.length ? new Date(Math.max(...times.map(Number))) : null }
}

/** Counts per value of one column, archived proofs included. */
export async function playsBy<K extends 'displayId' | 'creativeId' | 'campaignId' | 'status'>(db: PrismaClient, columns: K[], filter: Filter) {
  const [held, rolled] = await Promise.all([
    db.proofOfPlay.groupBy({ by: columns as Array<'displayId'>, where: proofs(filter), _count: { _all: true }, _max: { playbackStartedAt: true } }),
    db.proofRollup.groupBy({ by: columns as Array<'displayId'>, where: filter, _sum: { plays: true }, _max: { lastStartedAt: true } }),
  ])
  type Row = Record<K, string | null> & { plays: number; lastStartedAt: Date | null }
  const merged = new Map<string, Row>()
  const add = (source: object, plays: number, last: Date | null) => {
    // The rollup writes an absent campaign or creative as an empty string.
    const values = Object.fromEntries(columns.map(column => [column, (source as Record<string, string | null>)[column] || null])) as Record<K, string | null>
    const key = columns.map(column => values[column] ?? '').join('|'), row = merged.get(key)
    if (!row) merged.set(key, { ...values, plays, lastStartedAt: last })
    else { row.plays += plays; if (last && (!row.lastStartedAt || last > row.lastStartedAt)) row.lastStartedAt = last }
  }
  for (const row of held) add(row, row._count._all, row._max.playbackStartedAt)
  for (const row of rolled) add(row, row._sum.plays ?? 0, row._max.lastStartedAt)
  return [...merged.values()]
}
