import { Prisma, type PrismaClient } from '@prisma/client'
import { UNASSIGNABLE_DISPLAY_STATES } from './campaign-publish.js'
import { DISPLAY_COMMAND_OPEN_STATES } from './display-command.js'
import { DISPLAY_ONLINE_THRESHOLD_SECONDS, DISPLAY_STALE_THRESHOLD_SECONDS } from './display-health.js'

/** In order of precedence: a screen is listed under the first that applies. */
export const DELIVERY_STATES = [
  'NOT_ELIGIBLE', 'PLAYER_UPDATE_REQUIRED', 'NEVER_CONNECTED', 'OFFLINE', 'STALE', 'SYNC_FAILED',
  'PLAYBACK_FAILING', 'LOW_STORAGE', 'GPS_STALE', 'SYNC_PENDING', 'NO_RECENT_PLAY', 'DELIVERING', 'READY',
] as const
export type DeliveryState = (typeof DELIVERY_STATES)[number]
/** States an operator should act on. */
export const PROBLEM_STATES: DeliveryState[] = ['NOT_ELIGIBLE', 'PLAYER_UPDATE_REQUIRED', 'NEVER_CONNECTED', 'OFFLINE', 'STALE', 'SYNC_FAILED', 'PLAYBACK_FAILING', 'LOW_STORAGE', 'GPS_STALE', 'NO_RECENT_PLAY']

const SYNC_TYPES = ['SYNC_MANIFEST', 'REFRESH_MANIFEST']
const PENDING = DISPLAY_COMMAND_OPEN_STATES

export type DeliveryScreen = {
  displayId: string; name: string; deviceId: string; vehicle: string | null; state: DeliveryState
  lastHeartbeatAt: Date | null; appliedManifest: number | null; desiredManifest: number | null
  lastSyncAt: Date | null; syncError: string | null; lastPlayedAt: Date | null; playFailures: number; storageFreePercent: number | null
}

/** One row per assigned screen with its delivery state, derived from what the screen has reported. */
function screens(campaign: string | 'ALL_ACTIVE', now: Date) {
  const since = (seconds: number) => new Date(now.getTime() - seconds * 1000)
  return Prisma.sql`
    SELECT c.id AS "campaignId", d.id AS "displayId", d.name, d."deviceId", v."registrationNumber" AS vehicle, d."lastHeartbeatAt", d."manifestVersion" AS "appliedManifest",
      CASE WHEN sync.status IN (${Prisma.join(PENDING)}) THEN NULLIF(sync.payload->>'manifestVersion', '')::int ELSE NULL END AS "desiredManifest",
      synced."acknowledgedAt" AS "lastSyncAt",
      CASE WHEN sync.status = 'FAILED' THEN sync.error ELSE NULL END AS "syncError",
      proof."playbackStartedAt" AS "lastPlayedAt", failed.count AS "playFailures",
      CASE WHEN beat."storageTotal" > 0 THEN (beat."storageFree" * 100 / beat."storageTotal")::int ELSE NULL END AS "storageFreePercent",
      CASE
        WHEN d.state IN (${Prisma.join(UNASSIGNABLE_DISPLAY_STATES)}) OR d."pairingStatus" = 'UNPAIRED' THEN 'NOT_ELIGIBLE'
        WHEN NOT d."supportsDeliveryQuota" THEN 'PLAYER_UPDATE_REQUIRED'
        WHEN d."lastHeartbeatAt" IS NULL THEN 'NEVER_CONNECTED'
        WHEN d."lastHeartbeatAt" < ${since(DISPLAY_STALE_THRESHOLD_SECONDS)} THEN 'OFFLINE'
        WHEN d."lastHeartbeatAt" < ${since(DISPLAY_ONLINE_THRESHOLD_SECONDS)} THEN 'STALE'
        WHEN sync.status = 'FAILED' THEN 'SYNC_FAILED'
        WHEN failed.count >= 3 THEN 'PLAYBACK_FAILING'
        WHEN beat."storageTotal" > 0 AND beat."storageFree" * 10 < beat."storageTotal" THEN 'LOW_STORAGE'
        WHEN c."radiusKm" IS NOT NULL AND (d."lastLocationAt" IS NULL OR d."lastLocationAt" < ${since(600)}) THEN 'GPS_STALE'
        WHEN sync.status IN (${Prisma.join(PENDING)}) THEN 'SYNC_PENDING'
        WHEN c.status <> 'ACTIVE' OR c."startsAt" > ${now} OR c."endsAt" <= ${now} THEN 'READY'
        WHEN proof."playbackStartedAt" >= ${since(3600)} THEN 'DELIVERING'
        ELSE 'NO_RECENT_PLAY'
      END AS state
    FROM "DisplayCampaignAssignment" a
    JOIN "Campaign" c ON c.id = a."campaignId"
    JOIN "Display" d ON d.id = a."displayId"
    LEFT JOIN "Vehicle" v ON v.id = d."vehicleId"
    LEFT JOIN LATERAL (SELECT status, payload, error FROM "DisplayCommand" WHERE "displayId" = d.id AND "commandType" IN (${Prisma.join(SYNC_TYPES)}) AND status NOT IN ('CANCELLED', 'EXPIRED') ORDER BY "createdAt" DESC LIMIT 1) sync ON TRUE
    LEFT JOIN LATERAL (SELECT "acknowledgedAt" FROM "DisplayCommand" WHERE "displayId" = d.id AND "commandType" IN (${Prisma.join(SYNC_TYPES)}) AND status = 'ACKNOWLEDGED' ORDER BY "createdAt" DESC LIMIT 1) synced ON TRUE
    LEFT JOIN LATERAL (SELECT "playbackStartedAt" FROM "ProofOfPlay" WHERE "displayId" = d.id AND "campaignId" = c.id::text AND status = 'VALID' ORDER BY "playbackStartedAt" DESC LIMIT 1) proof ON TRUE
    LEFT JOIN LATERAL (SELECT count(*)::int AS count FROM "PlaybackEvent" WHERE "displayId" = d.id AND "campaignId" = c.id::text AND "eventType" = 'PLAY_FAILED' AND "occurredAt" >= ${since(3600)}) failed ON TRUE
    LEFT JOIN LATERAL (SELECT "storageFree", "storageTotal" FROM "DisplayHeartbeat" WHERE "displayId" = d.id ORDER BY "receivedAt" DESC LIMIT 1) beat ON TRUE
    WHERE a.active AND ${campaign === 'ALL_ACTIVE' ? Prisma.sql`c.status = 'ACTIVE' AND (c."startsAt" IS NULL OR c."startsAt" <= ${now}) AND (c."endsAt" IS NULL OR c."endsAt" > ${now})` : Prisma.sql`a."campaignId" = ${campaign}::uuid`}`
}

const stateFilter = (state?: DeliveryState | 'PROBLEMS') => state === 'PROBLEMS' ? Prisma.sql`WHERE s.state IN (${Prisma.join(PROBLEM_STATES)})` : state ? Prisma.sql`WHERE s.state = ${state}` : Prisma.empty

/** Counts cover every assigned screen; rows are one page of the chosen state. */
export async function campaignDelivery(db: PrismaClient, campaignId: string, query: { state?: DeliveryState | 'PROBLEMS'; skip?: number; take?: number } = {}, now = new Date()) {
  const [grouped, rows] = await Promise.all([
    db.$queryRaw<Array<{ state: DeliveryState; screens: number }>>(Prisma.sql`SELECT s.state, count(*)::int AS screens FROM (${screens(campaignId, now)}) s GROUP BY s.state`),
    db.$queryRaw<DeliveryScreen[]>(Prisma.sql`SELECT s.* FROM (${screens(campaignId, now)}) s ${stateFilter(query.state)} ORDER BY s.name, s."displayId" OFFSET ${query.skip ?? 0} LIMIT ${Math.min(query.take ?? 50, 200)}`),
  ])
  const counts = Object.fromEntries(grouped.map(item => [item.state, item.screens])) as Partial<Record<DeliveryState, number>>
  const assigned = grouped.reduce((sum, item) => sum + item.screens, 0)
  const matching = query.state === 'PROBLEMS' ? PROBLEM_STATES.reduce((sum, state) => sum + (counts[state] ?? 0), 0) : query.state ? counts[query.state] ?? 0 : assigned
  return { assigned, matching, counts, rows }
}

/**
 * Ask screens to fetch the campaign again. A screen that already has a sync waiting is left alone,
 * so repeating this cannot pile up commands. Screens that are not eligible are skipped.
 */
export async function retryDelivery(db: PrismaClient, campaignId: string, target: { displayIds?: string[]; state?: DeliveryState | 'PROBLEMS' }, now = new Date()) {
  const chosen = target.displayIds?.length
    ? Prisma.sql`WHERE s."displayId" IN (${Prisma.join(target.displayIds.map(id => Prisma.sql`${id}::uuid`))})`
    : stateFilter(target.state ?? 'PROBLEMS')
  const insert = Prisma.sql`
    INSERT INTO "DisplayCommand" (id, "displayId", "commandType", payload, "createdAt")
    SELECT gen_random_uuid(), s."displayId", 'SYNC_MANIFEST', jsonb_build_object('campaignId', ${campaignId}::text, 'reason', 'OPERATOR_RETRY'), ${now}
    FROM (${screens(campaignId, now)}) s ${chosen}
      AND s.state <> 'NOT_ELIGIBLE'
      AND NOT EXISTS (SELECT 1 FROM "DisplayCommand" p WHERE p."displayId" = s."displayId" AND p."commandType" IN (${Prisma.join(SYNC_TYPES)}) AND p.status IN (${Prisma.join(PENDING)}) AND (p."expiresAt" IS NULL OR p."expiresAt" > ${now}))`
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('campaign-delivery-retry'))`
    return tx.$executeRaw(insert)
  }, { maxWait: 10_000, timeout: 60_000 })
}

/** Screen counts by delivery state for every active campaign, in one query. */
export const activeDeliveryCounts = (db: PrismaClient, now = new Date()) =>
  db.$queryRaw<Array<{ campaignId: string; state: DeliveryState; screens: number }>>(Prisma.sql`SELECT s."campaignId", s.state, count(*)::int AS screens FROM (${screens('ALL_ACTIVE', now)}) s GROUP BY s."campaignId", s.state`)
