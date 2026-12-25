import { createHash } from 'node:crypto'
import { validateLayoutDraft } from './layout-studio.js'

const canonical = (v: unknown): unknown => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, value]) => [k, canonical(value)])) : v
type LayoutTarget = { pairingStatus: string; state: string; tags: string[]; appVersion: string | null; supportsSponsoredSlot: boolean; supportsDeliveryQuota: boolean }
const supportsLayoutPlayer = (version: string | null) => { const v = version?.match(/^(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number); return !!v && (v[0]! > 0 || v[1]! > 3 || v[1] === 3 && v[2]! >= 5) }

/** Every unmet native Standard V3 requirement. Assignment is allowed only when this is empty. */
export function layoutDeviceRequirements(d: LayoutTarget): Array<{ code: string; label: string }> {
  return [
    d.pairingStatus !== 'PAIRED' && { code: 'NOT_PAIRED', label: 'Screen is not paired' },
    ['DISABLED', 'DELETED', 'BLOCKED'].includes(d.state) && { code: 'SCREEN_BLOCKED', label: `Screen is ${d.state.toLowerCase()}` },
    !supportsLayoutPlayer(d.appVersion) && { code: 'PLAYER_VERSION', label: d.appVersion ? `Player ${d.appVersion} is older than 0.3.5` : 'Player version 0.3.5 or newer not reported' },
    !d.tags.includes('cap:live-layout-v1') && { code: 'LIVE_LAYOUT_CAPABILITY', label: 'Player has not reported live layout support' },
    !d.supportsSponsoredSlot && { code: 'SPONSORED_SLOT', label: 'Sponsored slot support not reported (needs a 1280x720 or larger display)' },
    !d.supportsDeliveryQuota && { code: 'DELIVERY_QUOTA', label: 'Delivery quota support not reported' },
  ].filter((item): item is { code: string; label: string } => Boolean(item))
}
export function standardLayoutDelivery(assignment: { id: string; revision: { id: string; revision: number; contract: unknown }; template: { state: string } } | undefined) {
  if (!assignment || assignment.template.state === 'ARCHIVED') return null
  const result = validateLayoutDraft(assignment.revision.contract)
  if (!result.draft || result.issues.length || result.draft.mode !== 'STANDARD' || result.draft.target.width !== 1280 || result.draft.target.height !== 720) return null
  const contractJson = JSON.stringify(canonical(result.draft))
  return { assignmentId: assignment.id, revisionId: assignment.revision.id, revision: assignment.revision.revision, contractHash: createHash('sha256').update(contractJson).digest('hex'), contractJson }
}
