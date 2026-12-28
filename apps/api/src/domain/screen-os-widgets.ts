import { z } from 'zod'
import { safeDestination } from './qr-destination.js'

export const screenWidgetTypes = ['CLOCK', 'WEATHER', 'NEARBY', 'REWARDS', 'POLL', 'CRICKET', 'MUSIC', 'DRIVER_INFO', 'ANNOUNCEMENT', 'LOST_ITEM', 'SUPPORT', 'BRIGHTNESS'] as const
const httpsUrl = z.string().max(2048).refine(value => safeDestination(value, false) !== null && !new URL(value).username && !new URL(value).password, 'An approved public HTTPS destination is required')
const dailyTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
export const screenWidgetSchema = z.object({
  id: z.string().trim().min(1).max(80), type: z.enum(screenWidgetTypes),
  sourceId: z.string().uuid(), title: z.string().trim().min(1).max(60),
  lines: z.array(z.string().max(90)).max(4), qrUrl: httpsUrl.optional(),
  sponsorLabel: z.string().max(40).optional(), updatedAt: z.iso.datetime({ offset: true }).optional(),
  validUntil: z.iso.datetime({ offset: true }).optional(), showFrom: dailyTime.optional(), showUntil: dailyTime.optional(),
}).strict().superRefine((widget, ctx) => {
  if (!['CLOCK', 'ANNOUNCEMENT'].includes(widget.type) && (!widget.updatedAt || !widget.validUntil))
    ctx.addIssue({ code: 'custom', message: 'This widget requires updatedAt and validUntil' })
  if (widget.updatedAt && widget.validUntil && Date.parse(widget.updatedAt) >= Date.parse(widget.validUntil))
    ctx.addIssue({ code: 'custom', message: 'validUntil must be later than updatedAt' })
  if (Boolean(widget.showFrom) !== Boolean(widget.showUntil)) ctx.addIssue({ code: 'custom', message: 'Both daily window times are required' })
  if (widget.type === 'DRIVER_INFO' && /@|(?:\+?\d[\s().-]*){7,}/.test([widget.title, ...widget.lines].join(' ')))
    ctx.addIssue({ code: 'custom', message: 'Driver information must not expose contact details' })
})
export const screenWidgetsSchema = z.array(screenWidgetSchema).max(12).superRefine((widgets, ctx) => {
  if (new Set(widgets.map(widget => widget.id)).size !== widgets.length) ctx.addIssue({ code: 'custom', message: 'Widget IDs must be unique' })
})
export type ScreenWidget = z.infer<typeof screenWidgetSchema>
export type WidgetSnapshot = Omit<ScreenWidget, 'sourceId'>
export const widgetSourceSchema = z.object({ name: z.string().trim().min(1).max(120), sourceUrl: httpsUrl,
  permittedTypes: z.array(z.enum(screenWidgetTypes)).min(1).max(12), approvalEvidence: z.string().trim().min(20).max(2000), maxAgeSeconds: z.number().int().min(60).max(86400).default(900) }).strict()

/** Invalid, withdrawn, future-dated and expired snapshots disappear independently of ads. */
export function resolveScreenWidgets(value: unknown, sources: Array<{ id: string; permittedTypes: string[]; revokedAt: Date | null; maxAgeSeconds?: number }>, now: Date): WidgetSnapshot[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, 12).flatMap(candidate => {
    const parsed = screenWidgetSchema.safeParse(candidate)
    if (!parsed.success) return []
    const widget = parsed.data
    const source = sources.find(source => source.id === widget.sourceId && !source.revokedAt && source.permittedTypes.includes(widget.type))
    if (!source) return []
    if (widget.updatedAt && now.getTime() - Date.parse(widget.updatedAt) > (source.maxAgeSeconds ?? 900) * 1000) return []
    if (widget.updatedAt && Date.parse(widget.updatedAt) > now.getTime() + 300_000) return []
    if (widget.validUntil && Date.parse(widget.validUntil) <= now.getTime()) return []
    const { sourceId: _sourceId, ...snapshot } = widget
    if (snapshot.updatedAt && snapshot.validUntil) snapshot.validUntil = new Date(Math.min(Date.parse(snapshot.validUntil), Date.parse(snapshot.updatedAt) + (source.maxAgeSeconds ?? 900) * 1000)).toISOString()
    return [snapshot]
  })
}


export function configuredWidgetSourceIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.slice(0, 12).flatMap(candidate => { const parsed = screenWidgetSchema.safeParse(candidate); return parsed.success ? [parsed.data.sourceId] : [] }))]
}
