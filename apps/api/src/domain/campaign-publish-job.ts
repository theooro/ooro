import { Prisma, type PrismaClient } from '@prisma/client'
import { assertSponsoredPlacement } from './campaign-guards.js'
import { CampaignPublishError, UNASSIGNABLE_DISPLAY_STATES } from './campaign-publish.js'

export class PublishJobError extends Error {
  constructor(readonly code: 'CAMPAIGN_UNAVAILABLE' | 'PUBLISH_IN_PROGRESS' | 'NOTHING_TO_PUBLISH' | 'SPONSORED_NEEDS_SELECTION', message: string) { super(message) }
}

const CLOSED = ['ARCHIVED', 'CANCELLED', 'STOPPED', 'COMPLETED']
const OPEN_JOB = ['QUEUED', 'RUNNING']
const MAX_ERRORS = 20
const lockCampaign = (tx: Prisma.TransactionClient, id: string) => tx.$queryRaw`SELECT 1 FROM "Campaign" WHERE id = ${id}::uuid FOR UPDATE`

/**
 * Record every screen matching the filter that is not already on the campaign. The list is fixed
 * now: screens registered later are never added by this job.
 */
export async function enqueuePublish(db: PrismaClient, request: { campaignId: string; screenType?: string; search?: string; actorId?: string }) {
  return db.$transaction(async tx => {
    await lockCampaign(tx, request.campaignId)
    const campaign = await tx.campaign.findUnique({ where: { id: request.campaignId }, select: { status: true, deliverySlot: true, creatives: { where: { status: 'APPROVED', deliverySlot: 'SPONSORED' }, select: { id: true }, take: 1 } } })
    if (!campaign || CLOSED.includes(campaign.status)) throw new PublishJobError('CAMPAIGN_UNAVAILABLE', 'This campaign can no longer take screens.')
    // The one-sponsor-per-screen check reads the whole selection, which a running batch cannot do.
    if (campaign.status === 'ACTIVE' && (campaign.deliverySlot === 'SPONSORED' || campaign.creatives.length)) throw new PublishJobError('SPONSORED_NEEDS_SELECTION', 'Pause this sponsored campaign before adding screens in bulk.')
    if (await tx.campaignPublishJob.count({ where: { campaignId: request.campaignId, status: { in: OPEN_JOB } } })) throw new PublishJobError('PUBLISH_IN_PROGRESS', 'This campaign is already being published. Wait for it to finish or cancel it.')
    const job = await tx.campaignPublishJob.create({ data: { campaignId: request.campaignId, actorId: request.actorId } })
    // These rules mirror the editor's filters (filterScreens over /api/admin/screens), so the count matches what is on screen.
    const search = request.search?.trim(), screenType = request.screenType?.trim()
    const like = `%${(search ?? '').replace(/[\\%_]/g, '\\$&')}%`
    const total = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "CampaignPublishTarget" ("jobId", "displayId")
      SELECT ${job.id}::uuid, d.id FROM "Display" d LEFT JOIN "Vehicle" v ON v.id = d."vehicleId" LEFT JOIN "ScreenInventoryConfig" c ON c."screenId" = d.id
      WHERE d.state NOT IN (${Prisma.join(UNASSIGNABLE_DISPLAY_STATES)})
        ${search ? Prisma.sql`AND (d.name ILIKE ${like} OR v."registrationNumber" ILIKE ${like} OR COALESCE(v.city, c.city) ILIKE ${like} OR v.area ILIKE ${like})` : Prisma.empty}
        ${screenType ? Prisma.sql`AND COALESCE(d."ownershipType", 'AUTO_SCREEN') = ${screenType}` : Prisma.empty}
        AND NOT EXISTS (SELECT 1 FROM "DisplayCampaignAssignment" a WHERE a."displayId" = d.id AND a."campaignId" = ${request.campaignId}::uuid AND a.active)`)
    if (!total) throw new PublishJobError('NOTHING_TO_PUBLISH', 'No other available screen matches this selection.')
    return tx.campaignPublishJob.update({ where: { id: job.id }, data: { total } })
  }, { timeout: 60_000 })
}

export async function cancelPublishJob(db: PrismaClient, jobId: string) {
  return (await db.campaignPublishJob.updateMany({ where: { id: jobId, status: { in: OPEN_JOB } }, data: { status: 'CANCELLED' } })).count === 1
}

const REFUSAL_HELP: Record<string, string> = {
  NOT_FOUND: 'The screen no longer exists.',
  DISABLED: 'The screen is disabled. Enable it, then publish again.',
  BLOCKED: 'The screen is blocked. Unblock it, then publish again.',
  MAINTENANCE: 'The screen is under maintenance. Publish again when it returns to service.',
  UNPAIRED: 'No player is paired with this screen. Pair one first.',
  DELETED: 'The screen has been removed.',
  PLAYER_UPDATE_REQUIRED: 'The screen player is too old for a running campaign. Update the player app.',
}
// A leading apostrophe stops a spreadsheet reading a screen name as a formula.
const csvCell = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`
const csvRow = (values: string[]) => `${values.map(csvCell).join(',')}\r\n`

/** Every screen a job refused and what to do about it, read a page at a time so no size limit applies. */
export async function* refusedScreensCsv(db: PrismaClient, jobId: string, page = 1000) {
  yield `\ufeff${csvRow(['Screen', 'Screen ID', 'Reason', 'What to do'])}`
  let after: string | undefined
  for (;;) {
    const refused = await db.campaignPublishTarget.findMany({ where: { jobId, state: 'REJECTED', ...(after ? { displayId: { gt: after } } : {}) }, orderBy: { displayId: 'asc' }, take: page, select: { displayId: true, reason: true } })
    if (!refused.length) return
    const names = new Map((await db.display.findMany({ where: { id: { in: refused.map(item => item.displayId) } }, select: { id: true, name: true } })).map(item => [item.id, item.name]))
    yield refused.map(item => csvRow([names.get(item.displayId) ?? '', item.displayId, item.reason ?? '', REFUSAL_HELP[item.reason ?? ''] ?? ''])).join('')
    after = refused.at(-1)!.displayId
  }
}

/** Assign one batch. Safe to run from several processes; a crash rolls the batch back for the next run. */
export async function runPublishBatch(db: PrismaClient, size = 500): Promise<boolean> {
  let claimedId: string | undefined
  return db.$transaction(async tx => {
    // Least recently touched first, so a job that keeps failing cannot hold up the others.
    const [claimed] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "CampaignPublishJob" WHERE status IN ('QUEUED', 'RUNNING') ORDER BY "updatedAt" LIMIT 1 FOR UPDATE SKIP LOCKED`
    if (!claimed) return false
    claimedId = claimed.id
    const job = await tx.campaignPublishJob.findUniqueOrThrow({ where: { id: claimed.id } })
    await lockCampaign(tx, job.campaignId)
    const campaign = await tx.campaign.findUniqueOrThrow({ where: { id: job.campaignId }, select: { status: true } })
    if (CLOSED.includes(campaign.status)) {
      await tx.campaignPublishJob.update({ where: { id: job.id }, data: { status: 'CANCELLED' } })
      return true
    }
    const live = campaign.status === 'ACTIVE'
    const batch = (await tx.campaignPublishTarget.findMany({ where: { jobId: job.id, state: 'PENDING' }, select: { displayId: true }, take: size })).map(item => item.displayId)
    const displays = new Map((await tx.display.findMany({ where: { id: { in: batch } }, select: { id: true, state: true, supportsDeliveryQuota: true } })).map(item => [item.id, item]))
    const refusals = new Map<string, string[]>()
    const eligible = batch.filter(id => {
      const display = displays.get(id)
      const reason = !display ? 'NOT_FOUND' : UNASSIGNABLE_DISPLAY_STATES.includes(display.state) ? display.state : live && !display.supportsDeliveryQuota ? 'PLAYER_UPDATE_REQUIRED' : null
      if (reason) refusals.set(reason, [...(refusals.get(reason) ?? []), id])
      return !reason
    })
    if (eligible.length) {
      const grant = { offlinePlaysAuthorized: null, unlimitedOfflineAuthorized: true }
      await tx.displayCampaignAssignment.updateMany({ where: { campaignId: job.campaignId, displayId: { in: eligible }, active: false }, data: { active: true, ...grant, offlineQuotaRevision: { increment: 1 } } })
      await tx.displayCampaignAssignment.createMany({ data: eligible.map(displayId => ({ campaignId: job.campaignId, displayId, ...grant })), skipDuplicates: true })
      if (live) {
        await assertSponsoredPlacement(tx, job.campaignId)
        await tx.displayCommand.createMany({ data: eligible.map(displayId => ({ displayId, commandType: 'SYNC_MANIFEST' as const, payload: { campaignId: job.campaignId, status: campaign.status }, expiresAt: null })) })
      }
    }
    await tx.campaignPublishTarget.updateMany({ where: { jobId: job.id, displayId: { in: eligible } }, data: { state: 'DONE' } })
    for (const [reason, ids] of refusals) await tx.campaignPublishTarget.updateMany({ where: { jobId: job.id, displayId: { in: ids } }, data: { state: 'REJECTED', reason } })
    const finished = batch.length < size
    await tx.campaignPublishJob.update({ where: { id: job.id }, data: { status: finished ? 'DONE' : 'RUNNING', attempts: 0, processed: { increment: batch.length }, rejected: { increment: batch.length - eligible.length } } })
    // Pages opened before this batch must not overwrite it.
    await tx.campaign.update({ where: { id: job.campaignId }, data: { updatedAt: new Date() } })
    return true
  }, { timeout: 60_000 }).catch(async error => {
    if (!claimedId) throw error
    const open = { id: claimedId, status: { in: OPEN_JOB } }
    // A refused placement will be refused again; anything else may pass on a later run.
    if (error instanceof CampaignPublishError) {
      await db.campaignPublishJob.updateMany({ where: open, data: { status: 'FAILED', error: error.message } })
      return true
    }
    await db.campaignPublishJob.updateMany({ where: open, data: { attempts: { increment: 1 } } })
    await db.campaignPublishJob.updateMany({ where: { ...open, attempts: { gte: MAX_ERRORS } }, data: { status: 'FAILED', error: 'Publishing stopped after repeated errors. Try again, and tell an administrator if it keeps failing.' } })
    throw error
  })
}

export async function runPublishJobs(db: PrismaClient, size = 500) {
  while (await runPublishBatch(db, size)) { /* one transaction per batch */ }
}
