import { createHmac } from 'node:crypto'
import { prisma } from '../prisma.js'
import { config } from '../config.js'
import { hashSecret } from '../http.js'
import type { WidgetSnapshot } from './screen-os-widgets.js'
import { validShift } from '../assignments.js'
import { ApiError } from '../errors.js'

export const passengerWebUrl = (token: string, action: string) => `${config.adminWebBaseUrl}/passenger#token=${encodeURIComponent(token)}&action=${encodeURIComponent(action)}`
const actions = { LOST_ITEM: 'LOST_ITEM', SUPPORT: 'ISSUE', BRIGHTNESS: 'DIM_REQUEST' } as const
/** Stable, display-bound, short-lived passenger tokens. They never authorize device APIs. */
export async function passengerWidgetLinks(displayId: string, widgets: WidgetSnapshot[], now: Date): Promise<WidgetSnapshot[]> {
  if (!widgets.some(widget => widget.type in actions)) return widgets
  return prisma.$transaction(async tx => {
    const results: WidgetSnapshot[] = []
    for (const widget of widgets) {
      const action = actions[widget.type as keyof typeof actions]
      if (!action) { results.push(widget); continue }
      let shift = await tx.driverShift.findFirst({ where: { displayId, endedAt: null } })
      if (action === 'DIM_REQUEST') {
        try { shift = await validShift(tx, shift) }
        catch (error) { if (error instanceof ApiError) continue; throw error }
      }
      const bucket = Math.floor(now.getTime() / 600_000)
      const expiresAt = new Date((bucket + 1) * 600_000)
      const token = createHmac('sha256', config.documentStorageKey).update(JSON.stringify(['screen-passenger-v1', displayId, action, shift?.id ?? null, bucket])).digest('hex')
      // Concurrent manifest requests share one token and cannot create an unbounded queue.
      const row = await tx.passengerAction.upsert({ where: { tokenHash: hashSecret(token) }, create: { tokenHash: hashSecret(token), displayId, shiftId: shift?.id, action, expiresAt }, update: {} })
      // A consumed link is hidden until the next bounded window, rather than reissued indefinitely.
      if (row.status !== 'ISSUED') continue
      results.push({ ...widget, qrUrl: passengerWebUrl(token, action), validUntil: new Date(Math.min(expiresAt.getTime(), widget.validUntil ? Date.parse(widget.validUntil) : expiresAt.getTime())).toISOString() })
    }
    return results
  })
}
