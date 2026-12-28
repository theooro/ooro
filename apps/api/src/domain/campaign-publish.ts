import { requiresOfferQrResolution, screenCapabilityProfile } from './screen-capabilities.js'
import { Prisma } from '@prisma/client'
import { canBecome } from './campaign-status.js'

export const UNASSIGNABLE_DISPLAY_STATES = ['DISABLED', 'BLOCKED', 'MAINTENANCE', 'UNPAIRED', 'DELETED']

export type RejectedScreen = { id: string; name: string; reason: string }

export class CampaignPublishError extends Error {
  constructor(readonly code: 'CAMPAIGN_CHANGED' | 'DISPLAY_NOT_ELIGIBLE' | 'DELIVERY_TARGET_REQUIRED', message: string, readonly rejected: RejectedScreen[] = []) { super(message) }
}

export type PublishRequest = {
  campaignId: string
  /**
   * The campaign's updatedAt as read by the caller; a newer value means someone else saved first.
   * Omitted only when the change does nothing but stop delivery, which must not lose to other writes.
   */
  expectedUpdatedAt?: Date
  /** The full intended selection. Omit to keep the current one; an empty list removes every screen. */
  screenIds?: string[]
  /** Changes to the current selection, for campaigns too large to repeat in full. */
  addScreenIds?: string[]
  removeScreenIds?: string[]
  /** The campaign enters delivery with this change. */
  activating: boolean
  /** The campaign is delivering after this change. */
  live: boolean
  /** Something screens show or obey changed, so kept screens must sync too. */
  contentChanged: boolean
  /** The status being saved, recorded on the sync command. */
  status?: string
  /** What the operator's page showed when it was loaded, so a stale page cannot undo a later pause or selection. */
  expected?: { status?: string; screenIds?: string[] }
}

const grant = { offlinePlaysAuthorized: null, unlimitedOfflineAuthorized: true }

/** Apply a screen selection inside the caller's transaction, so it commits or fails as a whole. */
export async function applyCampaignScreens(tx: Prisma.TransactionClient, request: PublishRequest) {
  const { campaignId, activating, live } = request
  await tx.$queryRaw`SELECT 1 FROM "Campaign" WHERE id = ${campaignId}::uuid FOR UPDATE`
  const campaign = await tx.campaign.findUniqueOrThrow({ where: { id: campaignId }, select: { updatedAt: true, status: true, metadata: true } })
  if (request.expectedUpdatedAt && campaign.updatedAt.getTime() !== request.expectedUpdatedAt.getTime()) throw new CampaignPublishError('CAMPAIGN_CHANGED', 'Someone else saved this campaign. Reload it and apply your change again.')

  const metadata = campaign.metadata && typeof campaign.metadata === 'object' && !Array.isArray(campaign.metadata) ? campaign.metadata as Record<string, unknown> : {}
  if (live && requiresOfferQrResolution(metadata.presentationLayout)) {
    const targetIds = request.screenIds ?? [...(await tx.displayCampaignAssignment.findMany({ where: { campaignId, active: true }, select: { displayId: true } })).map(row => row.displayId).filter(id => !request.removeScreenIds?.includes(id)), ...(request.addScreenIds ?? [])]
    const targets = await tx.display.findMany({ where: { id: { in: targetIds } }, select: { id: true, name: true, deviceOsDevice: { select: { capabilities: true, lastSeenAt: true } } } })
    const rejected = targets.flatMap(target => { const profile = screenCapabilityProfile(target.deviceOsDevice?.capabilities, target.deviceOsDevice?.lastSeenAt); return profile.offerQr ? [] : [{ id: target.id, name: target.name, reason: profile.offerQrReason! }] })
    if (rejected.length) throw new CampaignPublishError('DISPLAY_NOT_ELIGIBLE', 'Offer QR layouts require fresh screen-reported landscape resolution of at least 1280x720.', rejected)
  }

  // Rechecked under the row lock: the status may have moved since the caller read it.
  if (request.status && !canBecome(campaign.status, request.status)) throw new CampaignPublishError('CAMPAIGN_CHANGED', 'This campaign changed since you opened it. Reload it and apply your change again.')

  // A status or content change keeps the selection, so it runs in the database however large that is.
  if (request.screenIds === undefined && !request.addScreenIds && !request.removeScreenIds && !request.expected?.screenIds) return applyToCurrentScreens(tx, request, campaign.status)

  const current = (await tx.displayCampaignAssignment.findMany({ where: { campaignId, active: true }, select: { displayId: true } })).map(item => item.displayId)
  const { expected } = request
  const selection = (ids: string[]) => [...new Set(ids)].sort().join()
  if ((expected?.status && expected.status !== campaign.status) || (expected?.screenIds && selection(expected.screenIds) !== selection(current))) throw new CampaignPublishError('CAMPAIGN_CHANGED', 'This campaign changed since you opened it. Reload it and apply your change again.')
  const had = new Set(current), dropped = new Set(request.removeScreenIds)
  const target = [...new Set(request.screenIds ?? [...current.filter(id => !dropped.has(id)), ...(request.addScreenIds ?? [])])]
  const wanted = new Set(target)
  const added = target.filter(id => !had.has(id))
  const removed = current.filter(id => !wanted.has(id))
  const kept = target.filter(id => had.has(id))

  const displays = new Map((await tx.display.findMany({ where: { id: { in: target } }, select: { id: true, name: true, state: true, supportsDeliveryQuota: true } })).map(item => [item.id, item]))
  // Only newly chosen screens must be available: a screen that broke after assignment must not block a pause.
  const rejected: RejectedScreen[] = target.flatMap(id => {
    const display = displays.get(id)
    if (!display) return [{ id, name: id, reason: 'NOT_FOUND' }]
    if (!had.has(id) && UNASSIGNABLE_DISPLAY_STATES.includes(display.state)) return [{ id, name: display.name, reason: display.state }]
    if (live && !display.supportsDeliveryQuota) return [{ id, name: display.name, reason: 'PLAYER_UPDATE_REQUIRED' }]
    return []
  })
  if (rejected.length) throw new CampaignPublishError('DISPLAY_NOT_ELIGIBLE', `${rejected.length} selected screen(s) cannot take this campaign: ${rejected.slice(0, 5).map(item => `${item.name} (${item.reason})`).join(', ')}.`, rejected)
  if (activating && !target.some(id => !UNASSIGNABLE_DISPLAY_STATES.includes(displays.get(id)!.state))) throw new CampaignPublishError('DELIVERY_TARGET_REQUIRED', 'Assign at least one available screen before activating delivery.')

  if (removed.length) await tx.displayCampaignAssignment.updateMany({ where: { campaignId, displayId: { in: removed } }, data: { active: false } })
  if (added.length) {
    await tx.displayCampaignAssignment.updateMany({ where: { campaignId, displayId: { in: added } }, data: { active: true, ...grant, offlineQuotaRevision: { increment: 1 } } })
    await tx.displayCampaignAssignment.createMany({ data: added.map(displayId => ({ campaignId, displayId, ...grant })), skipDuplicates: true })
  }
  if (activating && kept.length) await tx.displayCampaignAssignment.updateMany({ where: { campaignId, displayId: { in: kept } }, data: { ...grant, offlineQuotaRevision: { increment: 1 } } })

  const notify = [...added, ...removed, ...(activating || request.contentChanged ? kept : [])]
  if (notify.length) await tx.displayCommand.createMany({ data: notify.map(displayId => ({ displayId, commandType: 'SYNC_MANIFEST', payload: { campaignId, status: request.status ?? campaign.status }, expiresAt: null })) })
  await tx.campaign.update({ where: { id: campaignId }, data: { updatedAt: new Date() } })
  return { screens: target.length, added: added.length, removed: removed.length, notified: notify.length }
}

async function applyToCurrentScreens(tx: Prisma.TransactionClient, request: PublishRequest, currentStatus: string) {
  const { campaignId, activating, live, expected } = request
  if (expected?.status && expected.status !== currentStatus) throw new CampaignPublishError('CAMPAIGN_CHANGED', 'This campaign changed since you opened it. Reload it and apply your change again.')
  const where = { campaignId, active: true }
  const screens = await tx.displayCampaignAssignment.count({ where })
  if (live) {
    const outdated = await tx.$queryRaw<Array<{ id: string; name: string }>>`SELECT d.id, d.name FROM "DisplayCampaignAssignment" a JOIN "Display" d ON d.id = a."displayId" WHERE a."campaignId" = ${campaignId}::uuid AND a.active AND NOT d."supportsDeliveryQuota" ORDER BY d.name LIMIT 100`
    if (outdated.length) throw new CampaignPublishError('DISPLAY_NOT_ELIGIBLE', `Selected screen(s) need a player update: ${outdated.slice(0, 5).map(item => `${item.name} (PLAYER_UPDATE_REQUIRED)`).join(', ')}.`, outdated.map(item => ({ ...item, reason: 'PLAYER_UPDATE_REQUIRED' })))
  }
  if (activating) {
    const [available] = await tx.$queryRaw<Array<{ found: boolean }>>(Prisma.sql`SELECT EXISTS (SELECT 1 FROM "DisplayCampaignAssignment" a JOIN "Display" d ON d.id = a."displayId" WHERE a."campaignId" = ${campaignId}::uuid AND a.active AND d.state NOT IN (${Prisma.join(UNASSIGNABLE_DISPLAY_STATES)})) AS found`)
    if (!available!.found) throw new CampaignPublishError('DELIVERY_TARGET_REQUIRED', 'Assign at least one available screen before activating delivery.')
    await tx.displayCampaignAssignment.updateMany({ where, data: { ...grant, offlineQuotaRevision: { increment: 1 } } })
  }
  const notified = activating || request.contentChanged
    ? await tx.$executeRaw`INSERT INTO "DisplayCommand" (id, "displayId", "commandType", payload, "createdAt") SELECT gen_random_uuid(), "displayId", 'SYNC_MANIFEST', jsonb_build_object('campaignId', ${campaignId}::text, 'status', ${request.status ?? currentStatus}::text), (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') FROM "DisplayCampaignAssignment" WHERE "campaignId" = ${campaignId}::uuid AND active`
    : 0
  await tx.campaign.update({ where: { id: campaignId }, data: { updatedAt: new Date() } })
  return { screens, added: 0, removed: 0, notified }
}
