import type { Prisma, PrismaClient } from '@prisma/client'
import { standardLayoutDelivery } from './layout-delivery.js'
import { CampaignPublishError, type RejectedScreen } from './campaign-publish.js'

type Db = PrismaClient | Prisma.TransactionClient
type Client = { organizationId: string | null; userId: string | null; email: string | null; agencyClientId: string | null; orderCampaignId: string | null }
type CampaignOwnerFields = { id: string; userId: string | null; ownerEmail: string | null; metadata: unknown; agencyClientId: string | null }

const ownerFields = { id: true, userId: true, ownerEmail: true, metadata: true, agencyClientId: true } as const

/** The client each campaign belongs to; null for an OORO house campaign. */
async function clientResolver(db: Db, campaigns: CampaignOwnerFields[]) {
  // A paid guest order has no account, so the record of its creation is what marks it as a client's.
  const orders = new Set((await db.auditLog.findMany({ where: { action: 'CAMPAIGN_CREATED_FROM_ORDER', entityType: 'Campaign', entityId: { in: campaigns.map(item => item.id) } }, select: { entityId: true } })).map(item => item.entityId))
  return (campaign: CampaignOwnerFields): Client | null => {
    const metadata = campaign.metadata && typeof campaign.metadata === 'object' ? campaign.metadata as Record<string, unknown> : {}
    const organizationId = typeof metadata.clientOrganizationId === 'string' ? metadata.clientOrganizationId : null
    const orderCampaignId = orders.has(campaign.id) ? campaign.id : null
    return organizationId || campaign.userId || campaign.ownerEmail || campaign.agencyClientId || orderCampaignId
      ? { organizationId, userId: campaign.userId, email: campaign.ownerEmail?.toLowerCase() ?? null, agencyClientId: campaign.agencyClientId, orderCampaignId } : null
  }
}

/**
 * Of these stored files, the ones that belong to a client other than the target campaign's.
 * Client files cannot enter a house campaign through here, so a file a house campaign holds is
 * OORO's to share. A client's submitted file stays theirs wherever it has been scheduled.
 */
export async function foreignAssetKeys(db: Db, campaignId: string, storageKeys: string[]) {
  const campaign = await db.campaign.findUniqueOrThrow({ where: { id: campaignId }, select: ownerFields })
  const [assets, submissions] = await Promise.all([
    db.asset.findMany({ where: { storageKey: { in: storageKeys } }, select: { storageKey: true, creative: { select: { campaign: { select: ownerFields } } } } }),
    db.creativeSubmission.findMany({ where: { storageKey: { in: storageKeys } }, select: { storageKey: true, organizationId: true } }),
  ])
  const clientOf = await clientResolver(db, [campaign, ...assets.map(item => item.creative.campaign)])
  const target = clientOf(campaign)
  const memberships = target?.userId ? (await db.organizationMember.findMany({ where: { userId: target.userId }, select: { organizationId: true } })).map(item => item.organizationId) : []
  const isTarget = (owner: Client) => !target ? false
    // One agency account serves several clients, and each order stands alone.
    : owner.orderCampaignId || target.orderCampaignId ? owner.orderCampaignId === target.orderCampaignId
    : owner.agencyClientId || target.agencyClientId ? owner.agencyClientId === target.agencyClientId
    : owner.organizationId && target.organizationId ? owner.organizationId === target.organizationId
    : Boolean((owner.userId && owner.userId === target.userId) || (owner.email && owner.email === target.email))
  return storageKeys.filter((key, index) => {
    if (storageKeys.indexOf(key) !== index) return false
    const submitters = submissions.filter(item => item.storageKey === key).map(item => item.organizationId)
    // Scheduling a submission onto a house campaign keeps it internal, so that is allowed.
    if (submitters.length) return target !== null && !submitters.some(id => target.organizationId ? id === target.organizationId : memberships.includes(id))
    const owners = assets.filter(item => item.storageKey === key).map(item => clientOf(item.creative.campaign))
    if (!owners.length || owners.includes(null)) return false
    return !owners.some(owner => isTarget(owner!))
  })
}

const sponsored = { OR: [{ deliverySlot: 'SPONSORED' as const }, { creatives: { some: { status: 'APPROVED', deliverySlot: 'SPONSORED' as const } } }] }

/**
 * Screens of this campaign on which its sponsored ad would silently never play: the player or
 * layout has no sponsored slot, or another live campaign already holds the only one.
 */
export async function sponsoredPlacementProblems(db: Db, campaignId: string): Promise<RejectedScreen[]> {
  const campaign = await db.campaign.findFirst({ where: { id: campaignId, ...sponsored }, select: { startsAt: true, endsAt: true, metadata: true } })
  if (!campaign) return []
  const assignments = await db.displayCampaignAssignment.findMany({ where: { campaignId, active: true }, select: { display: { select: {
    id: true, name: true, supportsSponsoredSlot: true, zoneConfig: { select: { layoutContractVersion: true } },
    layoutAssignments: { where: { state: 'ACTIVE', revokedAt: null }, orderBy: { assignedAt: 'desc' }, take: 1, include: { revision: true, template: { select: { state: true } } } },
    sponsorSlotAuthorization: { select: { campaignId: true, campaign: { select: { status: true, startsAt: true, endsAt: true } } } },
    campaignAssignments: { where: { active: true, campaignId: { not: campaignId }, campaign: { status: 'ACTIVE', ...sponsored } }, select: { campaign: { select: { startsAt: true, endsAt: true } } } },
  } } } })
  const threeZone = (campaign.metadata as Record<string, unknown> | null)?.presentationLayout === 'THREE_ZONE_AD_SPONSOR_QR_V1'
  const overlaps = (other: { startsAt: Date | null; endsAt: Date | null }) => (!campaign.startsAt || !other.endsAt || other.endsAt > campaign.startsAt) && (!campaign.endsAt || !other.startsAt || other.startsAt < campaign.endsAt)
  return assignments.flatMap(({ display }) => {
    const held = display.sponsorSlotAuthorization
    // The authorized creative wins the slot over anything scheduled, including another campaign's.
    const booked = held?.campaignId === campaignId ? false
      : held?.campaign.status === 'ACTIVE' && overlaps(held.campaign) || display.campaignAssignments.some(item => overlaps(item.campaign))
    const version = standardLayoutDelivery(display.layoutAssignments[0]) ? 3 : display.zoneConfig?.layoutContractVersion ?? 2
    const reason = !display.supportsSponsoredSlot || (version < 3 && !threeZone) ? 'SPONSORED_SLOT_UNSUPPORTED'
      : booked ? 'SPONSORED_SLOT_BOOKED' : null
    return reason ? [{ id: display.id, name: display.name, reason }] : []
  })
}

/** Call at the end of a transaction that leaves a campaign delivering, so the whole change rolls back. */
export async function assertSponsoredPlacement(db: Prisma.TransactionClient, campaignId: string) {
  if (!await db.campaign.count({ where: { id: campaignId, ...sponsored } })) return
  // Held until commit, so a second activation reads this one before deciding the slot is free.
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ooro:sponsored-slot'))`
  const rejected = await sponsoredPlacementProblems(db, campaignId)
  if (rejected.length) throw new CampaignPublishError('DISPLAY_NOT_ELIGIBLE', `The sponsored ad would not play on ${rejected.length} screen(s): ${rejected.slice(0, 5).map(item => `${item.name} (${item.reason})`).join(', ')}.`, rejected)
}

/** Removing this creative would leave a delivering campaign with nothing to show. */
export async function isOnlyCreativeOfLiveCampaign(db: Db, creativeId: string) {
  const creative = await db.creative.findUnique({ where: { id: creativeId }, select: { status: true, campaignId: true, campaign: { select: { status: true } } } })
  if (!creative || creative.status !== 'APPROVED' || creative.campaign.status !== 'ACTIVE') return false
  return await db.creative.count({ where: { campaignId: creative.campaignId, status: 'APPROVED', id: { not: creativeId } } }) === 0
}
