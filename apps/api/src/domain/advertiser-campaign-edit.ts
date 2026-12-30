// What an advertiser may change on their own campaign. Anything after approval is changed by OORO,
// and screen-facing content (offer, call to action, layout) is never taken from advertiser metadata.
export const ADVERTISER_EDITABLE_STATUSES = ['DRAFT', 'READY', 'CREATIVE_REQUIRED', 'REJECTED']

const ADVERTISER_METADATA_KEYS = ['goal', 'audience', 'city', 'area', 'media', 'deliveryTier', 'target', 'timezone']

export const ADVERTISER_LOCKED_FUNDING = ['PAID', 'FUNDED']

export const canAdvertiserEdit = (status: string, funding = 'UNFUNDED') => ADVERTISER_EDITABLE_STATUSES.includes(status) && !ADVERTISER_LOCKED_FUNDING.includes(funding)

export function advertiserMetadata(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  return Object.fromEntries(Object.entries(input).filter(([key]) => ADVERTISER_METADATA_KEYS.includes(key)))
}
