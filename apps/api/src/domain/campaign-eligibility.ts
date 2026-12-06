import { createHash } from 'node:crypto'
import { randomBytes } from 'node:crypto'
import { prisma } from '../prisma.js'
import { config } from '../config.js'
import { scheduleRules, intervalSeconds } from './scheduling.js'
import { safeDestination } from './qr-destination.js'

export type ManifestReason = 'NO_ASSIGNMENT' | 'DISPLAY_DISABLED' | 'NO_ACTIVE_CAMPAIGN' | 'OUTSIDE_SCHEDULE' | 'NO_ELIGIBLE_CREATIVE'
export type DisplayManifestItem = { id: string; campaignId: string; creativeId: string; assetId: string; type: string; url: string; checksum: string | null; durationSeconds: number; priority: number; playsPerLoop: number; exclusive?: boolean; sequence?: number; intervalSeconds?: number; scheduleId?: string; startAt: string | null; endAt: string | null; daysOfWeek: number[]; startTime: string | null; endTime: string | null; fitMode: string; qrEnabled: boolean; qrTargetUrl: string | null; qrLabel: string | null; qrVersion: number; offer: Record<string, unknown> }
export type DisplayLayoutSelection = 'V3_SPONSORED' | 'FOUR_ZONE' | 'AD_NAV_OFFER' | 'SPLIT_50_25_25' | 'FULLSCREEN_AD' | 'FULLSCREEN_SERVICE' | 'SPECIAL_CAMPAIGN'
export type DisplayManifest = { manifestId: string; version: number; generatedAt: string; expiresAt: string; layoutVersion: 1 | 3; layout: string | { type: string; contractVersion?: number; primaryWidthPercent: number; adHeightPercent: number; qrHeightPercent: number; newsScrollSpeed: number }; news: { scrollSpeed: number; announcements: Array<{ id: string; text: string; priority: number }> }; items: DisplayManifestItem[]; sponsoredItem?: DisplayManifestItem | null; sponsorSlot?: { contractVersion: 1; slotId: 'V3_SPONSOR'; creative: { campaignId: string; creativeId: string; assetId: string } | null } }
export const MANIFEST_AUTHORIZATION_LEASE_MS = 15 * 60_000
export const manifestValidUntil = (now: Date) => new Date(now.getTime() + MANIFEST_AUTHORIZATION_LEASE_MS)
export function selectManifestDeliverySlots<T extends { campaignId: string; type: string; priority: number; id: string }>(items: T[], campaigns: Array<{ id: string; deliverySlot?: string | null }>, v3: boolean) {
  const slots = new Map(campaigns.map(campaign => [campaign.id, campaign.deliverySlot ?? 'MAIN']))
  const mainItems = items.filter(item => slots.get(item.campaignId) !== 'SPONSORED')
  const sponsoredItem = v3 ? items.filter(item => slots.get(item.campaignId) === 'SPONSORED' && item.type.toUpperCase() === 'IMAGE').sort((a,b) => b.priority - a.priority || a.campaignId.localeCompare(b.campaignId) || a.id.localeCompare(b.id))[0] ?? null : null
  return { mainItems, sponsoredItem }
}
export function authorizedAllocationWindow(scheduleStart: Date, scheduleEnd: Date, allocationDate: Date, campaignStart: Date | null, campaignEnd: Date | null) {
  const startAt = new Date(Math.max(scheduleStart.getTime(), allocationDate.getTime(), campaignStart?.getTime() ?? Number.NEGATIVE_INFINITY))
  const endAt = new Date(Math.min(scheduleEnd.getTime(), allocationDate.getTime() + 86_400_000, campaignEnd?.getTime() ?? Number.POSITIVE_INFINITY))
  return endAt > startAt ? { startAt, endAt } : null
}
export type DisplayLayoutPreference = { layoutType: DisplayLayoutSelection; layoutContractVersion: number; primaryWidthPercent: number; adHeightPercent: number; qrHeightPercent: number; newsScrollSpeed: number } | null
const displayLayoutSelections = new Set<DisplayLayoutSelection>(['V3_SPONSORED', 'FOUR_ZONE', 'AD_NAV_OFFER', 'SPLIT_50_25_25', 'FULLSCREEN_AD', 'FULLSCREEN_SERVICE', 'SPECIAL_CAMPAIGN'])
export function resolveDisplayLayout(preference: DisplayLayoutPreference) {
  const v3 = !preference || (preference.layoutType === 'V3_SPONSORED' && preference.layoutContractVersion === 3)
  if (v3) return { layoutVersion: 3 as const, hasSponsorSlot: true, layout: { type: 'FOUR_ZONE', contractVersion: 3, primaryWidthPercent: 80, adHeightPercent: 85, qrHeightPercent: 50, newsScrollSpeed: preference?.newsScrollSpeed ?? 42 } }
  if (preference.layoutContractVersion !== 1 || preference.layoutType === 'V3_SPONSORED' || !displayLayoutSelections.has(preference.layoutType)) return resolveDisplayLayout(null)
  return { layoutVersion: 1 as const, hasSponsorSlot: false, layout: { type: preference.layoutType, contractVersion: 1, primaryWidthPercent: preference.primaryWidthPercent, adHeightPercent: preference.adHeightPercent, qrHeightPercent: preference.qrHeightPercent, newsScrollSpeed: preference.newsScrollSpeed } }
}
export function deviceManifestPayload(manifest: DisplayManifest, displayId: string, timezone = 'Asia/Kolkata') {
  return { version: manifest.version, manifestId: manifest.manifestId, screenId: displayId, generatedAt: manifest.generatedAt, validUntil: manifest.expiresAt, timezone, layout: manifest.layout, layoutVersion: manifest.layoutVersion, sponsorSlot: manifest.layoutVersion === 3 ? manifest.sponsorSlot ?? { contractVersion: 1 as const, slotId: 'V3_SPONSOR' as const, creative: null } : undefined, news: manifest.news, items: manifest.items, ...(manifest.sponsoredItem ? { sponsoredItem: manifest.sponsoredItem } : {}) }
}
type SponsorCandidate = { slotId: string; contractVersion: number; campaignId: string; creativeId: string; approved: boolean; campaignEligible: boolean; assetId: string; assetActive: boolean; assetUrl: string; checksum: string | null; endAt: Date | null }
export type V3SponsorEditorCandidate = { campaignId: string; campaignName: string; creativeId: string; creativeName: string; type: string; assetId: string; assetUrl: string; checksum: string | null; approved: boolean; assetActive: boolean }
export type V3SponsorEditorOption = Omit<V3SponsorEditorCandidate, 'assetUrl' | 'approved' | 'assetActive' | 'type'> & { type: 'IMAGE' | 'VIDEO' }
export function eligibleV3SponsorEditorOptions(items: DisplayManifestItem[], candidates: V3SponsorEditorCandidate[]): V3SponsorEditorOption[] {
  const rendered = new Map(items.map(item => [`${item.campaignId}:${item.creativeId}:${item.assetId}`, item]))
  const options = new Map<string, V3SponsorEditorOption>()
  for (const candidate of candidates) {
    const key = `${candidate.campaignId}:${candidate.creativeId}:${candidate.assetId}`
    const item = rendered.get(key)
    if (!item || !['IMAGE','VIDEO'].includes(candidate.type.toUpperCase()) || item.type.toUpperCase() !== candidate.type.toUpperCase() || !candidate.approved || !candidate.assetActive || !candidate.assetUrl.startsWith('https://') || !candidate.checksum?.match(/^[a-f0-9]{64}$/i) || item.url !== candidate.assetUrl || item.checksum !== candidate.checksum) continue
    options.set(key, { campaignId: candidate.campaignId, campaignName: candidate.campaignName, creativeId: candidate.creativeId, creativeName: candidate.creativeName, type: candidate.type.toUpperCase() as 'IMAGE' | 'VIDEO', assetId: candidate.assetId, checksum: candidate.checksum })
  }
  return [...options.values()].sort((a,b) => a.campaignName.localeCompare(b.campaignName) || a.creativeName.localeCompare(b.creativeName))
}
export function selectV3SponsorSlot(candidate: SponsorCandidate | null, scheduledPrimaryItems: DisplayManifestItem[], now: Date) {
  const empty = { contractVersion: 1 as const, slotId: 'V3_SPONSOR' as const, creative: null }
  if (!candidate || candidate.slotId !== empty.slotId || candidate.contractVersion !== 1 || !candidate.approved || !candidate.campaignEligible || !candidate.assetActive || !candidate.assetUrl.startsWith('https://') || !candidate.checksum?.match(/^[a-f0-9]{64}$/i) || (candidate.endAt && candidate.endAt <= now)) return empty
  const item = scheduledPrimaryItems.find(value => value.campaignId === candidate.campaignId && value.creativeId === candidate.creativeId && value.assetId === candidate.assetId && value.url === candidate.assetUrl && value.checksum === candidate.checksum)
  return item ? { ...empty, creative: { campaignId: item.campaignId, creativeId: item.creativeId, assetId: item.assetId } } : empty
}
// Display manifest versions are persisted in PostgreSQL INT4-backed fields.
// Seven hex digits keep the deterministic hash-derived version positive and
// within the signed 32-bit range while retaining stable change detection.
export const manifestVersionFromDigest = (digest: string) => Number.parseInt(digest.slice(0, 7), 16)
export const manifestVersionFor = (value: unknown) => manifestVersionFromDigest(createHash('sha256').update(JSON.stringify(value)).digest('hex'))
const assetBaseUrl = () => process.env.PUBLIC_ASSET_BASE_URL?.trim().replace(/\/$/, '') || (process.env.NODE_ENV === 'production' ? '' : 'http://127.0.0.1:3000')
export const deliveryAssetUrl = (url: string) => {
  const configuredBase = assetBaseUrl()
  try {
    const parsed = new URL(url, configuredBase || 'http://127.0.0.1:3000')
    if (configuredBase && ['localhost', '127.0.0.1', '0.0.0.0'].includes(parsed.hostname)) return `${configuredBase}${parsed.pathname}${parsed.search}`
    if (url.startsWith('http://') || url.startsWith('https://')) return url
  } catch { /* use the configured base for a malformed/relative storage URL */ }
  return `${configuredBase}${url.startsWith('/') ? url : `/${url}`}`
}

const trackingToken = () => randomBytes(24).toString('base64url')

async function trackingUrlFor(displayId: string, campaignId: string, creativeId: string, destination: unknown, ctaTypeValue: unknown, now: Date) {
  const destinationUrl = safeDestination(destination, config.nodeEnv === 'development')
  if (!destinationUrl) return null
  const ctaType = typeof ctaTypeValue === 'string' ? ctaTypeValue : 'WEBSITE'
  let link = await prisma.campaignTrackingLink.findFirst({ where: { campaignId, creativeId, displayId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, orderBy: { createdAt: 'asc' } })
  if (!link) link = await prisma.campaignTrackingLink.create({ data: { token: trackingToken(), campaignId, creativeId, displayId, destinationUrl, ctaType } })
  else if (link.destinationUrl !== destinationUrl || link.ctaType !== ctaType) link = await prisma.campaignTrackingLink.update({ where: { id: link.id }, data: { destinationUrl, ctaType } })
  return { id: link.id, url: `${config.trackingBaseUrl}/go/${link.token}` }
}

export async function buildDisplayManifest(displayId: string, now = new Date(), options: { createTrackingLinks?: boolean } = {}): Promise<{ manifest: DisplayManifest; reasons: ManifestReason[] }> {
  const display = await prisma.display.findUnique({ where: { id: displayId }, include: { vehicle: true, zoneConfig: true, sponsorSlotAuthorization: { include: { campaign: true, creative: { include: { asset: true } } } }, campaignAssignments: { where: { active: true }, include: { campaign: { include: { schedule: true, creatives: { where: { status: 'APPROVED' }, include: { asset: true } } } } } } } })
  const reasons: ManifestReason[] = []
  if (!display || !display.deviceTokenHash || ['DISABLED','BLOCKED','MAINTENANCE'].includes(display.state)) return { manifest: emptyManifest(now), reasons: ['DISPLAY_DISABLED'] }
  if (!display.campaignAssignments.length) reasons.push('NO_ASSIGNMENT')
  // Scheduled campaigns are prefetched before startAt. Android's schedule
  // engine controls playback timing from the manifest item dates.
  const eligible = display.campaignAssignments.filter(({ campaign }) => ['ACTIVE', 'SCHEDULED'].includes(campaign.status) && (!campaign.endsAt || campaign.endsAt >= now))
  if (!eligible.length && display.campaignAssignments.length) reasons.push('NO_ACTIVE_CAMPAIGN')
  const items: DisplayManifest["items"] = (await Promise.all(eligible.flatMap(({ campaign }) => campaign.creatives.filter((creative) => creative.asset?.active && creative.asset.url).map(async (creative) => {
    const metadata = campaign.metadata && typeof campaign.metadata === 'object' && !Array.isArray(campaign.metadata) ? campaign.metadata as Record<string, unknown> : {}
    const offer = metadata.offer && typeof metadata.offer === 'object' && !Array.isArray(metadata.offer) ? metadata.offer as Record<string, unknown> : metadata
    const legacyOffer = metadata.offer && typeof metadata.offer === 'object' && !Array.isArray(metadata.offer) ? metadata.offer as Record<string, unknown> : metadata
    const qrEnabled = creative.qrEnabled || Boolean(legacyOffer.ctaUrl ?? metadata.ctaUrl)
    const qrTarget = creative.qrTargetUrl ?? legacyOffer.ctaUrl ?? metadata.ctaUrl
    const trackingLink = qrEnabled && options.createTrackingLinks !== false ? await trackingUrlFor(displayId, campaign.id, creative.id, qrTarget, legacyOffer.ctaType ?? metadata.ctaType, now) : null
    const trackingUrl = trackingLink?.url ?? null
    const indiaDayStart = new Date(`${now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}T00:00:00+05:30`)
    const scanCount = trackingUrl ? await prisma.qrScan.count({ where: { campaignId: campaign.id, creativeId: creative.id, displayId, occurredAt: { gte: indiaDayStart } } }) : null
    const schedule = metadata.adminSchedule && typeof metadata.adminSchedule === 'object' && !Array.isArray(metadata.adminSchedule) ? metadata.adminSchedule as Record<string, unknown> : metadata;
    const playsPerLoop = typeof schedule.playsPerLoop === 'number' ? Math.max(1, Math.min(28, Math.round(schedule.playsPerLoop))) : 1;
    const dayNumbers: Record<string, number> = { MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6, SUN: 7 };
    const daysOfWeek = Array.isArray(schedule.days) ? schedule.days.map(day => dayNumbers[String(day).slice(0, 3).toUpperCase()]).filter((day): day is number => Boolean(day)) : [];
    return { id: creative.id, campaignId: campaign.id, creativeId: creative.id, assetId: creative.asset!.id, type: creative.type.toUpperCase() === 'VIDEO' ? 'VIDEO' : 'IMAGE', url: deliveryAssetUrl(creative.asset!.url), checksum: creative.asset!.checksum, durationSeconds: creative.asset!.durationSeconds ?? creative.durationSeconds, priority: campaign.priority, playsPerLoop, startAt: campaign.startsAt?.toISOString() ?? null, endAt: campaign.endsAt?.toISOString() ?? null, daysOfWeek, startTime: typeof schedule.startTime === 'string' ? schedule.startTime : null, endTime: typeof schedule.endTime === 'string' ? schedule.endTime : null, fitMode: typeof metadata.fitMode === 'string' ? metadata.fitMode : 'FIT', qrEnabled: Boolean(trackingUrl), qrTargetUrl: trackingUrl, qrLabel: creative.qrLabel ?? (typeof legacyOffer.ctaLabel === 'string' ? legacyOffer.ctaLabel : null), qrVersion: creative.qrVersion, offer: { ...offer, brandName: creative.brandName ?? metadata.brand ?? metadata.brandName, promotionalText: creative.promotionalText, ...(trackingUrl ? { qrUrl: trackingUrl, authorizedDestinationId: trackingLink?.id, scanCount, scanCountDisplayEnabled: offer.scanCountDisplayEnabled === true } : { qrUrl: null, authorizedDestinationId: null, scanCount: null }) } }
  })))).sort((a, b) => b.priority - a.priority || a.campaignId.localeCompare(b.campaignId) || a.id.localeCompare(b.id))
  const scheduledItems: DisplayManifest['items'] = []
  for (const assignment of eligible) {
    const schedule = assignment.campaign.schedule
    const campaignItems = items.filter(item => item.campaignId === assignment.campaign.id)
    if (!schedule) { scheduledItems.push(...campaignItems); continue }
    if (schedule.status !== 'PUBLISHED' || schedule.endsAt <= now) continue
    const rules = scheduleRules.parse(schedule.rules)
    // Only deliver paid/reserved dates. Prefetch remains safe for disconnected players.
    const allocations = await prisma.inventoryAllocation.findMany({ where: { campaignId: assignment.campaign.id, screenId: displayId, status: { in: ['RESERVED','ACTIVE'] }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], date: { gte: new Date(schedule.startsAt.toISOString().slice(0,10)), lte: new Date(Math.min(schedule.endsAt.getTime(),now.getTime()+7*86400000)).toISOString().slice(0,10)+'T00:00:00.000Z' } }, select: {date:true}, distinct:['date'] })
    for (const allocation of allocations) {
      const window = authorizedAllocationWindow(schedule.startsAt, schedule.endsAt, allocation.date, assignment.campaign.startsAt, assignment.campaign.endsAt)
      if (!window || window.endAt <= now) continue
      for (const [sequence,creativeId] of rules.creativeIds.entries()) {
        const item = campaignItems.find(i=>i.creativeId===creativeId)
        if (!item) continue
        const windows = rules.windows.length ? rules.windows : [{start:null,end:null}]
        for (const [windowIndex,windowRule] of windows.entries()) scheduledItems.push({...item,id:`${schedule.id}:${allocation.date.toISOString().slice(0,10)}:${sequence}:${windowIndex}`,scheduleId:schedule.id,sequence,exclusive:schedule.exclusive,priority:schedule.priority,daysOfWeek:rules.days,startAt:window.startAt.toISOString(),endAt:window.endAt.toISOString(),startTime:windowRule.start,endTime:windowRule.end,intervalSeconds:intervalSeconds(rules),playsPerLoop:rules.mode==='WEIGHTED'?rules.value:rules.mode==='SHARE'?Math.max(1,Math.round(28*rules.value/100)):1,durationSeconds:item.type==='IMAGE'?rules.imageDurationSeconds:item.durationSeconds})
      }
    }
  }
  items.splice(0,items.length,...scheduledItems)
  if (!items.length && eligible.length) reasons.push('NO_ELIGIBLE_CREATIVE')
  // Restore the established passenger layout for legacy campaigns that still
  // carry the old fullscreen default.
  const configured = display.zoneConfig
  const preference = configured ? { layoutType: configured.layoutType as DisplayLayoutSelection, layoutContractVersion: configured.layoutContractVersion, primaryWidthPercent: configured.primaryWidthPercent, adHeightPercent: configured.adHeightPercent, qrHeightPercent: configured.qrHeightPercent, newsScrollSpeed: configured.newsScrollSpeed } : null
  const presentation = resolveDisplayLayout(preference)
  const v3 = presentation.layoutVersion === 3
  const layout = presentation.layout
  const city = display.vehicle?.city
  const announcements = v3 ? [] : await prisma.newsAnnouncement.findMany({ where: { active: true, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }, display.vehicleId ? { OR: [{ vehicleId: null }, { vehicleId: display.vehicleId }] } : { vehicleId: null }, city ? { OR: [{ city: null }, { city }] } : { city: null }] }, orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }], take: 12, select: { id: true, text: true, priority: true } })
  const { mainItems, sponsoredItem } = selectManifestDeliverySlots(scheduledItems, eligible.map(({ campaign }) => ({ id: campaign.id, deliverySlot: campaign.deliverySlot })), v3)
  const authorization = display.sponsorSlotAuthorization
  const sponsorSlot = presentation.hasSponsorSlot ? selectV3SponsorSlot(authorization ? { slotId: authorization.slotId, contractVersion: authorization.contractVersion, campaignId: authorization.campaignId, creativeId: authorization.creativeId, approved: authorization.creative.status === 'APPROVED', campaignEligible: eligible.some(value => value.campaign.id === authorization.campaignId), assetId: authorization.creative.asset?.id ?? '', assetActive: Boolean(authorization.creative.asset?.active), assetUrl: authorization.creative.asset?.url ? deliveryAssetUrl(authorization.creative.asset.url) : '', checksum: authorization.creative.asset?.checksum ?? null, endAt: authorization.campaign.endsAt } : null, mainItems, now) : undefined
  const versionItems = mainItems.map((item) => ({ ...item, offer: Object.fromEntries(Object.entries(item.offer).filter(([key]) => key !== 'scanCount')) }))
  const news = { scrollSpeed: layout.newsScrollSpeed, announcements }
  const digest = createHash('sha256').update(JSON.stringify({ displayId, layoutVersion: presentation.layoutVersion, layout, news, items: versionItems, ...(v3 ? { sponsoredItem, sponsorSlot } : {}) })).digest('hex')
  return { manifest: { manifestId: `manifest-${digest.slice(0, 24)}`, version: manifestVersionFromDigest(digest), generatedAt: now.toISOString(), expiresAt: manifestValidUntil(now).toISOString(), layoutVersion: presentation.layoutVersion, layout, news, items: mainItems, ...(v3 ? { sponsoredItem, sponsorSlot } : {}) }, reasons }
}
const emptyManifest = (now: Date): DisplayManifest => ({ manifestId: 'manifest-empty', version: 0, generatedAt: now.toISOString(), expiresAt: manifestValidUntil(now).toISOString(), layoutVersion: 3, layout: { type: 'FOUR_ZONE', contractVersion: 3, primaryWidthPercent: 80, adHeightPercent: 85, qrHeightPercent: 50, newsScrollSpeed: 42 }, news: { scrollSpeed: 42, announcements: [] }, items: [], sponsorSlot: { contractVersion: 1, slotId: 'V3_SPONSOR', creative: null } })
