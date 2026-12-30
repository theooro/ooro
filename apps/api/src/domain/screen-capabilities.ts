import { z } from 'zod'

const displayMetrics = z.object({ widthPx: z.number().int().positive().max(16384), heightPx: z.number().int().positive().max(16384), densityDpi: z.number().int().positive().max(2000).optional() })
export function screenCapabilityProfile(capabilities: unknown, reportedAt: Date | null | undefined, now = new Date()) {
  const record = capabilities && typeof capabilities === 'object' && !Array.isArray(capabilities) ? capabilities as Record<string, unknown> : {}
  const parsed = displayMetrics.safeParse(record.display)
  const fresh = Boolean(reportedAt && Number.isFinite(reportedAt.getTime()) && now.getTime() - reportedAt.getTime() <= 15 * 60_000 && reportedAt.getTime() <= now.getTime() + 300_000)
  const display = parsed.success ? parsed.data : null
  const offerQr = Boolean(fresh && display && display.widthPx >= 1280 && display.heightPx >= 720 && display.widthPx >= display.heightPx)
  return { id: display ? `SCREEN_${display.widthPx}X${display.heightPx}` : 'SCREEN_UNREPORTED', version: 1, display, fresh, orientation: display ? display.widthPx >= display.heightPx ? 'LANDSCAPE' : 'PORTRAIT' : 'UNKNOWN', offerQr, offerQrReason: !display ? 'RESOLUTION_NOT_REPORTED' : !fresh ? 'RESOLUTION_REPORT_STALE' : !offerQr ? 'OFFER_QR_RESOLUTION_UNSUPPORTED' : null, widgets: Array.isArray(record.widgets) ? record.widgets.filter((value): value is string => typeof value === 'string').slice(0, 12) : null, physicalAcceptance: 'UNVERIFIED' as const }
}
export const requiresOfferQrResolution = (layout: unknown) => ['FOUR_ZONE_V3', 'THREE_ZONE_AD_SPONSOR_QR_V1'].includes(String(layout))
