import { z } from 'zod'
import { creativeTypeMatchesWidget, type LayoutDraft, type LayoutZone, type WidgetType } from '../../apps/api/src/domain/layout-studio'
import { MBOX_PROFILE_ID, mboxProfile, profileOptions } from '../../apps/api/src/domain/layout-studio'

export const layoutCatalogSchema = z.object({
  creatives: z.array(z.object({ id: z.string().uuid(), name: z.string(), type: z.enum(['IMAGE', 'VIDEO']), previewUrl: z.string().url().optional(), mimeType: z.string().nullable().optional(), campaign: z.object({ id: z.string().uuid(), name: z.string(), deliverySlot: z.string() }) })),
  unavailableCreatives: z.array(z.object({ id: z.string().uuid(), name: z.string(), reason: z.string() })).optional(),
  destinations: z.array(z.object({ id: z.string().uuid(), ctaType: z.string(), consumerUrl: z.string().url().optional(), destinationUrl: z.string().url().optional(), brandName: z.string().nullable().optional(), offerTitle: z.string().nullable().optional(), promotionalText: z.string().nullable().optional(), offerSubtitle: z.string().nullable().optional(), offerValue: z.string().nullable().optional(), ctaLabel: z.string().nullable().optional(), campaign: z.object({ id: z.string().uuid().optional(), name: z.string() }), creative: z.object({ id: z.string().uuid(), name: z.string(), brandName: z.string().nullable().optional(), promotionalText: z.string().nullable().optional(), qrLabel: z.string().nullable().optional() }).optional() })),
})
export type LayoutCatalog = z.infer<typeof layoutCatalogSchema>

export function selectLayoutProfile(draft: LayoutDraft, id: LayoutDraft['profileId']): LayoutDraft {
  const profile = profileOptions.find(profile => profile.id === id)!
  return { ...draft, profileId: id, target: { ...profile.target }, screenType: profile.screenType, capabilityProfileVersion: id === MBOX_PROFILE_ID ? mboxProfile.revision : undefined }
}

export function selectLayoutScreenType(draft: LayoutDraft, type: NonNullable<LayoutDraft['screenType']>): LayoutDraft {
  const current = profileOptions.find(profile => profile.id === draft.profileId)!
  return selectLayoutProfile(draft, current.screenType === type ? current.id : profileOptions.find(profile => profile.screenType === type)!.id)
}

export function changeLayoutWidgetType(zone: LayoutZone, type: WidgetType): LayoutZone {
  // Layout Studio persists geometry and widget type. Scheduler resolves the
  // currently authorized creative; QR widgets resolve the eligible campaign
  // offer. A draft never pins a creative or destination identifier.
  return { ...zone, type, fit: 'FIT', contentBinding: { kind: 'NONE' }, rotation: undefined }
}

export function layoutBindingOptions(type: WidgetType): LayoutZone['contentBinding']['kind'][] {
  if (type === 'SPONSORED_AD') return ['APPROVED_SPONSOR']
  if (['QR_OFFER', 'STATIC_QR', 'EXTERNAL_DESTINATION'].includes(type)) return ['NONE', 'AUTHORIZED_DESTINATION']
  if (['MAIN_AD', 'IMAGE', 'VIDEO', 'LOGO', 'BACKGROUND_IMAGE'].includes(type)) return ['NONE', 'APPROVED_CREATIVE']
  return ['NONE']
}

export function matchingLayoutCreatives(catalog: LayoutCatalog, zone: LayoutZone) {
  return catalog.creatives.filter(creative => creativeTypeMatchesWidget(zone.type, creative.type) && (zone.type === 'SPONSORED_AD' ? creative.campaign.deliverySlot === 'SPONSORED' : creative.campaign.deliverySlot !== 'SPONSORED'))
}

type Geometry = LayoutZone['geometry']
export type LayoutAlignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'
export function alignLayoutZoneGeometry(geometry: Geometry, to: LayoutAlignment): Geometry {
  const round = (value: number) => Math.round(Math.max(0, value) * 1000) / 1000
  const x = { left: 0, center: (1 - geometry.width) / 2, right: 1 - geometry.width }
  const y = { top: 0, middle: (1 - geometry.height) / 2, bottom: 1 - geometry.height }
  return to in x ? { ...geometry, x: round(x[to as keyof typeof x]) } : { ...geometry, y: round(y[to as keyof typeof y]) }
}

export type LayoutAssignmentRow = { state: string; assignedAt: string; revision: { revision: number }; compatibility: { status?: string } }
export type ScreenDeliveryState = 'INCOMPATIBLE' | 'READY' | 'PENDING' | 'APPLIED' | 'FAILED' | 'ROLLED_BACK' | 'REPLACED'

/** `history` is one screen's assignments of one layout. Connectivity is reported separately. */
export function screenDeliveryState(unmet: Array<{ code: string }>, history: LayoutAssignmentRow[]): ScreenDeliveryState {
  const rows = [...history].sort((a, b) => b.assignedAt.localeCompare(a.assignedAt))
  const active = rows.find(row => row.state === 'ACTIVE')
  if (!active) return unmet.length ? 'INCOMPATIBLE' : rows.length ? 'REPLACED' : 'READY'
  if (active.compatibility.status === 'FAILED') return 'FAILED'
  if (active.compatibility.status !== 'APPLIED') return 'PENDING'
  return rows.some(row => row.revision.revision > active.revision.revision) ? 'ROLLED_BACK' : 'APPLIED'
}

/** Keep a failed/non-JSON upstream response distinct from an empty catalog. */
export async function readLayoutResponse<T>(response: Response): Promise<{ data: T; requestId?: string }> {
  const payload = await response.json().catch(() => null)
  const id = typeof payload?.requestId === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(payload.requestId) ? ` · request ${payload.requestId}` : ''
  if (!response.ok) throw new Error(`${payload?.error?.message || 'Layout Studio request failed'} (HTTP ${response.status}${id})`)
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !('data' in payload)) throw new Error(`Invalid Layout Studio response (HTTP ${response.status}${id}).`)
  return payload
}
