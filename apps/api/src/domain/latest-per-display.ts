import { Prisma, type PrismaClient } from '@prisma/client'

/**
 * Ids of each screen's newest records, one indexed lookup per screen.
 * Prisma's nested `take` reads every row of every listed screen and trims in memory,
 * so it must not be used across many screens on tables that grow with time.
 */
type Db = PrismaClient | Prisma.TransactionClient

const perDisplay = async (db: Db, displayIds: string[], newest: Prisma.Sql) => displayIds.length
  ? (await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT found.id FROM unnest(${displayIds}::uuid[]) AS screen(id) CROSS JOIN LATERAL (${newest}) AS found`)).map(row => row.id)
  : []

export const latestHeartbeatIds = (db: Db, displayIds: string[]) => perDisplay(db, displayIds,
  Prisma.sql`SELECT id FROM "DisplayHeartbeat" WHERE "displayId" = screen.id ORDER BY "receivedAt" DESC LIMIT 1`)

export const latestVerifiedProofIds = (db: Db, displayIds: string[]) => perDisplay(db, displayIds,
  Prisma.sql`SELECT id FROM "ProofOfPlay" WHERE "displayId" = screen.id AND status = 'VALID' AND "playbackCompleted" ORDER BY "playbackStartedAt" DESC LIMIT 1`)

export const recentCommandIds = (db: Db, displayIds: string[], limit: number) => perDisplay(db, displayIds,
  Prisma.sql`SELECT id FROM "DisplayCommand" WHERE "displayId" = screen.id ORDER BY "createdAt" DESC LIMIT ${limit}`)

export const latestCampaignProofIds = (db: Db, displayIds: string[], campaignId: string) => perDisplay(db, displayIds,
  Prisma.sql`SELECT id FROM "ProofOfPlay" WHERE "displayId" = screen.id AND "campaignId" = ${campaignId} ORDER BY "playbackStartedAt" DESC LIMIT 1`)

export const latestCampaignCommandIds = (db: Db, displayIds: string[], campaignId: string) => perDisplay(db, displayIds,
  Prisma.sql`SELECT id FROM "DisplayCommand" WHERE "displayId" = screen.id AND "commandType"::text IN ('SYNC_MANIFEST', 'REFRESH_MANIFEST') AND payload ->> 'campaignId' = ${campaignId} ORDER BY "createdAt" DESC LIMIT 1`)

/** Index rows by screen, newest first as they were asked for. */
export function byDisplay<T extends { displayId: string }>(rows: T[]) {
  const grouped = new Map<string, T[]>()
  for (const row of rows) grouped.set(row.displayId, [...(grouped.get(row.displayId) ?? []), row])
  return grouped
}
