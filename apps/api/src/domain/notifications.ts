import { Prisma, type PrismaClient } from '@prisma/client'
import { activeDeliveryCounts, type DeliveryState } from './campaign-delivery.js'

/** One-time events older than this are not announced, so a first run does not flood anyone with history. */
const EVENT_WINDOW_DAYS = 7
const ENDING_SOON_DAYS = 3
/** A condition that returns this soon after clearing reopens the same alert instead of raising a new one. */
const REOPEN_WITHIN_MINUTES = 60

const insert = (db: PrismaClient, select: Prisma.Sql) => db.$executeRaw(Prisma.sql`
  INSERT INTO "Notification" (id, audience, type, severity, title, body, "campaignId", "accountId", "organizationId", "dedupeKey", "createdAt")
  SELECT gen_random_uuid(), n.* FROM (${select}) n
  ON CONFLICT ("dedupeKey") DO NOTHING`)

type Row = { audience: 'STAFF' | 'CLIENT'; type: string; severity?: 'INFO' | 'WARNING' | 'CRITICAL'; title: string; body: Prisma.Sql; campaign?: Prisma.Sql; account?: Prisma.Sql; organization?: Prisma.Sql; key: Prisma.Sql; at: Date; from: Prisma.Sql }
const rows = (row: Row) => Prisma.sql`SELECT ${row.audience}::text, ${row.type}::text, ${row.severity ?? 'INFO'}::text, ${row.title}::text, ${row.body},
  ${row.campaign ?? Prisma.sql`NULL::uuid`}, ${row.account ?? Prisma.sql`NULL::uuid`}, ${row.organization ?? Prisma.sql`NULL::uuid`}, ${row.key}, ${row.at}::timestamp ${row.from}`

/** Things that happened once: each is announced once, whichever part of the platform did it. */
async function announceEvents(db: PrismaClient, now: Date) {
  const since = new Date(now.getTime() - EVENT_WINDOW_DAYS * 86_400_000)
  const soon = new Date(now.getTime() + ENDING_SOON_DAYS * 86_400_000)
  const audited = (action: string, entity: string) => Prisma.sql`l.action = ${action} AND l."entityType" = ${entity} AND l."createdAt" >= ${since}`
  const client = Prisma.sql`(c."userId" IS NOT NULL OR c."ownerEmail" IS NOT NULL)`
  const campaign = Prisma.sql`c.id`
  const name = (text: string) => Prisma.sql`c.name || ${text}`
  const events: Row[] = [
    { audience: 'STAFF', type: 'CREATIVE_SUBMITTED', title: 'Creative waiting for review', body: Prisma.sql`cr.name || ' on ' || c.name`, campaign, key: Prisma.sql`'creative-submitted:' || cr.id`, at: now,
      from: Prisma.sql`FROM "Creative" cr JOIN "Campaign" c ON c.id = cr."campaignId" WHERE cr.status = 'PENDING_REVIEW' AND c.status NOT IN ('ARCHIVED', 'CANCELLED', 'COMPLETED')` },
    { audience: 'STAFF', type: 'CREATIVE_SUBMITTED', title: 'Creative waiting for review', body: Prisma.sql`s."fileName" || ' from ' || (SELECT o.name FROM "Organization" o WHERE o.id = s."organizationId")`, organization: Prisma.sql`s."organizationId"`, key: Prisma.sql`'submission-submitted:' || s.id`, at: now,
      from: Prisma.sql`FROM "CreativeSubmission" s WHERE s.status = 'PENDING_REVIEW'` },
    { audience: 'STAFF', type: 'CAMPAIGN_AWAITING_APPROVAL', title: 'Paid campaign waiting for approval', body: name(' is paid and not yet approved.'), campaign, key: Prisma.sql`'awaiting-approval:' || c.id`, at: now,
      from: Prisma.sql`FROM "Campaign" c WHERE c."commercialFundingStatus" = 'PAID' AND c.status IN ('DRAFT', 'CREATIVE_REQUIRED', 'READY')` },
    { audience: 'CLIENT', type: 'PAYMENT_CONFIRMED', title: 'Payment confirmed', body: name(': we have recorded your payment.'), campaign, key: Prisma.sql`'payment:' || l.id`, at: now,
      from: Prisma.sql`FROM "AuditLog" l JOIN "Campaign" c ON c.id::text = l."entityId" WHERE ${audited('CAMPAIGN_PAYMENT_RECORDED', 'Campaign')} AND ${client}` },
    { audience: 'CLIENT', type: 'CAMPAIGN_APPROVED', title: 'Campaign approved', body: name(' has been approved.'), campaign, key: Prisma.sql`'approved:' || c.id`, at: now,
      from: Prisma.sql`FROM "AuditLog" l JOIN "Campaign" c ON c.id::text = l."entityId" WHERE ${audited('CAMPAIGN_APPROVED', 'Campaign')} AND ${client}` },
    { audience: 'CLIENT', type: 'CREATIVE_REVIEWED', title: 'Creative reviewed', body: Prisma.sql`cr.name || ' on ' || c.name || ' was ' || lower(cr.status) || '.'`, campaign, key: Prisma.sql`'creative-reviewed:' || cr.id || ':' || cr.status`, at: now,
      from: Prisma.sql`FROM "AuditLog" l JOIN "Creative" cr ON cr.id::text = l."entityId" JOIN "Campaign" c ON c.id = cr."campaignId" WHERE ${audited('CREATIVE_REVIEWED', 'Creative')} AND cr.status IN ('APPROVED', 'REJECTED') AND ${client}` },
    { audience: 'CLIENT', type: 'CREATIVE_REVIEWED', title: 'Creative reviewed', body: Prisma.sql`s."fileName" || ' was ' || lower(replace(s.status, '_', ' ')) || '.'`, organization: Prisma.sql`s."organizationId"`, key: Prisma.sql`'submission-reviewed:' || s.id || ':' || s.status`, at: now,
      from: Prisma.sql`FROM "AuditLog" l JOIN "CreativeSubmission" s ON s.id::text = l."entityId" WHERE ${audited('CREATIVE_SUBMISSION_REVIEWED', 'CreativeSubmission')} AND s.status <> 'PENDING_REVIEW'` },
    { audience: 'CLIENT', type: 'CAMPAIGN_LIVE', title: 'Campaign is live', body: name(' is now running.'), campaign, key: Prisma.sql`'live:' || c.id`, at: now,
      from: Prisma.sql`FROM "Campaign" c WHERE c.status = 'ACTIVE' AND (c."startsAt" IS NULL OR c."startsAt" <= ${now}) AND (c."endsAt" IS NULL OR c."endsAt" > ${now}) AND (c."startsAt" >= ${since} OR c."updatedAt" >= ${since}) AND ${client}` },
    ...(['CLIENT', 'STAFF'] as const).map((audience): Row => ({ audience, type: 'CAMPAIGN_ENDING', severity: 'WARNING', title: 'Campaign ends soon', body: Prisma.sql`c.name || ' ends on ' || to_char(c."endsAt" AT TIME ZONE 'UTC' AT TIME ZONE c.timezone, 'DD Mon YYYY') || '. Plan the renewal now.'`, campaign, key: Prisma.sql`'ending:' || ${audience} || ':' || c.id || ':' || c."endsAt"`, at: now,
      from: Prisma.sql`FROM "Campaign" c WHERE c.status = 'ACTIVE' AND c."endsAt" > ${now} AND c."endsAt" <= ${soon} ${audience === 'CLIENT' ? Prisma.sql`AND ${client}` : Prisma.empty}` })),
    { audience: 'CLIENT', type: 'CAMPAIGN_ENDED', title: 'Campaign ended', body: name(' has reached its end date.'), campaign, key: Prisma.sql`'ended:' || c.id || ':' || c."endsAt"`, at: now,
      from: Prisma.sql`FROM "Campaign" c WHERE c."endsAt" <= ${now} AND c."endsAt" >= ${since} AND c.status IN ('ACTIVE', 'PAUSED', 'COMPLETED') AND ${client}` },
    { audience: 'STAFF', type: 'DELIVERY_FAILURE', severity: 'CRITICAL', title: 'Bulk publishing failed', body: Prisma.sql`c.name || ': ' || COALESCE(j.error, 'the job stopped.')`, campaign, key: Prisma.sql`'publish-failed:' || j.id`, at: now,
      from: Prisma.sql`FROM "CampaignPublishJob" j JOIN "Campaign" c ON c.id = j."campaignId" WHERE j.status = 'FAILED' AND j."updatedAt" >= ${since}` },
  ]
  await runAll(events.map(event => () => insert(db, rows(event))))
}

/** Runs every step even if one fails, then reports the failures together. */
async function runAll(steps: Array<() => Promise<unknown>>) {
  const failures: unknown[] = []
  for (const step of steps) try { await step() } catch (error) { failures.push(error) }
  if (failures.length) throw new AggregateError(failures, `${failures.length} notification step(s) failed`)
}

/** Review reminders close once someone has handled the item. */
async function closeHandled(db: PrismaClient, now: Date) {
  const close = (type: string, stillOpen: Prisma.Sql) => db.$executeRaw(Prisma.sql`UPDATE "Notification" n SET "resolvedAt" = ${now}, "dedupeKey" = n."dedupeKey" || ':' || n.id WHERE n.type = ${type} AND n."resolvedAt" IS NULL AND NOT EXISTS (${stillOpen})`)
  await close('CREATIVE_SUBMITTED', Prisma.sql`SELECT 1 FROM "Creative" cr WHERE n."dedupeKey" = 'creative-submitted:' || cr.id AND cr.status = 'PENDING_REVIEW' UNION ALL SELECT 1 FROM "CreativeSubmission" s WHERE n."dedupeKey" = 'submission-submitted:' || s.id AND s.status = 'PENDING_REVIEW'`)
  await close('CAMPAIGN_AWAITING_APPROVAL', Prisma.sql`SELECT 1 FROM "Campaign" c WHERE c.id = n."campaignId" AND c.status IN ('DRAFT', 'CREATIVE_REQUIRED', 'READY')`)
}

/** Radius wallets that cannot keep delivering. The threshold defaults to an empty wallet. */
async function lowBalances(db: PrismaClient, now: Date, thresholdPaise: bigint) {
  const open = Prisma.sql`EXISTS (SELECT 1 FROM "RadiusBooking" b WHERE b."accountId"::text = w."accountId" AND b.status IN ('PENDING', 'APPROVED', 'ACTIVE') AND b."endsAt" > ${now})`
  await db.$executeRaw(Prisma.sql`UPDATE "Notification" n SET "resolvedAt" = ${now}, "dedupeKey" = n."dedupeKey" || ':' || n.id FROM "AdBalanceAccount" w
    WHERE n.type = 'LOW_BALANCE' AND n."resolvedAt" IS NULL AND n."accountId"::text = w."accountId" AND (w."cachedBalancePaise" > ${thresholdPaise} OR NOT ${open})`)
  await insert(db, rows({ audience: 'CLIENT', type: 'LOW_BALANCE', severity: 'WARNING', title: 'Ad balance is low', body: Prisma.sql`'Recharge to keep your radius campaigns delivering.'`, account: Prisma.sql`w."accountId"::uuid`, key: Prisma.sql`'low-balance:' || w."accountId"`, at: now,
    from: Prisma.sql`FROM "AdBalanceAccount" w WHERE w."cachedBalancePaise" <= ${thresholdPaise} AND ${open}` }))
}

const CONDITIONS: Array<{ type: string; severity: 'WARNING' | 'CRITICAL'; title: string; states: DeliveryState[]; describe: (screens: number) => string }> = [
  { type: 'DELIVERY_FAILURE', severity: 'CRITICAL', title: 'Screens failing to deliver', states: ['SYNC_FAILED', 'PLAYBACK_FAILING', 'LOW_STORAGE', 'PLAYER_UPDATE_REQUIRED'], describe: n => `${n} screen(s) have sync, playback, storage or player problems` },
  { type: 'SCREEN_OUTAGE', severity: 'WARNING', title: 'Assigned screens are offline', states: ['OFFLINE', 'NEVER_CONNECTED'], describe: n => `${n} assigned screen(s) are offline or never connected` },
  { type: 'UNDER_DELIVERY', severity: 'WARNING', title: 'Screens connected but not playing', states: ['NO_RECENT_PLAY', 'GPS_STALE', 'NOT_ELIGIBLE'], describe: n => `${n} assigned screen(s) have no confirmed play, stale GPS or are not eligible` },
]

/** One open alert per campaign and condition, updated as the count changes and closed when it clears. */
async function campaignConditions(db: PrismaClient, now: Date) {
  const counts = await activeDeliveryCounts(db, now)
  const campaigns = new Map((await db.campaign.findMany({ where: { id: { in: counts.map(item => item.campaignId) } }, select: { id: true, name: true } })).map(item => [item.id, item.name]))
  for (const condition of CONDITIONS) {
    const affected = new Map<string, number>()
    for (const item of counts) if (condition.states.includes(item.state)) affected.set(item.campaignId, (affected.get(item.campaignId) ?? 0) + item.screens)
    const prefix = `${condition.type.toLowerCase()}:`
    const existing = await db.notification.findMany({
      where: { type: condition.type, dedupeKey: { startsWith: prefix }, OR: [{ resolvedAt: null }, { resolvedAt: { gte: new Date(now.getTime() - REOPEN_WITHIN_MINUTES * 60_000) } }] },
      orderBy: { resolvedAt: 'desc' }, select: { id: true, campaignId: true, dedupeKey: true, body: true, resolvedAt: true },
    })
    const open = new Map<string, (typeof existing)[number]>()
    const recent = new Map<string, string>()
    for (const alert of existing) {
      if (!alert.campaignId) continue
      if (!alert.resolvedAt) open.set(alert.campaignId, alert)
      else if (!recent.has(alert.campaignId)) recent.set(alert.campaignId, alert.id)
    }
    const cleared = [...open.values()].filter(alert => !affected.has(alert.campaignId!))
    if (cleared.length) await db.$executeRaw(Prisma.sql`UPDATE "Notification" SET "resolvedAt" = ${now}, "dedupeKey" = "dedupeKey" || ':' || id WHERE id IN (${Prisma.join(cleared.map(alert => Prisma.sql`${alert.id}::uuid`))})`)
    const created: Prisma.NotificationCreateManyInput[] = []
    for (const [campaignId, count] of affected) {
      if (!campaigns.has(campaignId)) continue
      const body = `${campaigns.get(campaignId)}: ${condition.describe(count)}.`
      const current = open.get(campaignId)
      const reopen = recent.get(campaignId)
      if (current) { if (current.body !== body) await db.notification.update({ where: { id: current.id }, data: { body } }) }
      else if (reopen) await db.notification.update({ where: { id: reopen }, data: { body, resolvedAt: null, dedupeKey: prefix + campaignId } })
      else created.push({ audience: 'STAFF', type: condition.type, severity: condition.severity, title: condition.title, body, campaignId, dedupeKey: prefix + campaignId, createdAt: now })
    }
    if (created.length) await db.notification.createMany({ data: created, skipDuplicates: true })
  }
}

/** Safe to run from several processes and to repeat: every alert has a unique key. */
export async function sweepNotifications(db: PrismaClient, options: { now?: Date; lowBalancePaise?: bigint } = {}) {
  const now = options.now ?? new Date()
  await runAll([
    () => closeHandled(db, now),
    () => announceEvents(db, now),
    () => lowBalances(db, now, options.lowBalancePaise ?? BigInt(0)),
    () => campaignConditions(db, now),
  ])
}

export async function listNotifications(db: PrismaClient, readerId: string, where: Prisma.NotificationWhereInput, query: { skip?: number; unreadOnly?: boolean } = {}) {
  const unread: Prisma.NotificationWhereInput = { AND: [where, { resolvedAt: null, reads: { none: { readerId } } }] }
  const filter = query.unreadOnly ? unread : where
  const [items, total, unreadCount] = await Promise.all([
    db.notification.findMany({ where: filter, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: query.skip ?? 0, take: 50, include: { reads: { where: { readerId }, select: { readAt: true } } } }),
    db.notification.count({ where: filter }),
    db.notification.count({ where: unread }),
  ])
  return { total, unread: unreadCount, items: items.map(({ reads, dedupeKey: _key, ...item }) => ({ ...item, read: reads.length > 0 })) }
}

/** Marks only alerts the reader can see. Without ids, everything visible to them. */
export async function markRead(db: PrismaClient, readerId: string, where: Prisma.NotificationWhereInput, ids?: string[]) {
  const visible = await db.notification.findMany({ where: { AND: [where, ids ? { id: { in: ids } } : {}, { reads: { none: { readerId } } }] }, select: { id: true } })
  if (visible.length) await db.notificationRead.createMany({ data: visible.map(item => ({ notificationId: item.id, readerId })), skipDuplicates: true })
  return visible.length
}
