import { Prisma } from '@prisma/client'
import { ApiError, notFound } from '../errors.js'
import { resolveScreenWidgets, type ScreenWidget } from './screen-os-widgets.js'

export const MAX_WIDGET_COHORT = 200
export type WidgetPublishTarget = { displayId: string; revision: number }
/** The same validation and atomic write path serves individual screens and reviewed group snapshots. */
export async function publishScreenWidgets(tx: Prisma.TransactionClient, input: { targets: WidgetPublishTarget[]; widgets: ScreenWidget[]; actor: { userId: string; role: string }; requestId: string; groupId?: string }) {
  const targets = [...input.targets].sort((a, b) => a.displayId.localeCompare(b.displayId))
  if (!targets.length || targets.length > MAX_WIDGET_COHORT || new Set(targets.map(target => target.displayId)).size !== targets.length) throw new ApiError('VALIDATION_ERROR', 'Choose between 1 and 200 unique screens', 422)
  const ids = targets.map(target => target.displayId)
  const screens = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM "Display" WHERE id IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))}) AND state <> 'DELETED' ORDER BY id FOR UPDATE`)
  if (screens.length !== ids.length) throw notFound('One or more screens are no longer available')
  const configurations = new Map((await tx.screenOsConfiguration.findMany({ where: { displayId: { in: ids } }, select: { displayId: true, revision: true } })).map(row => [row.displayId, row.revision]))
  if (targets.some(target => (configurations.get(target.displayId) ?? 0) !== target.revision)) throw new ApiError('SCREEN_CONFIGURATION_CHANGED', 'Reload the target screens before saving; nothing was published', 409)
  const sourceIds = [...new Set(input.widgets.map(widget => widget.sourceId))]
  if (sourceIds.length) await tx.$queryRaw(Prisma.sql`SELECT id FROM "WidgetSource" WHERE id IN (${Prisma.join(sourceIds.map(id => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR SHARE`)
  const sources = sourceIds.length ? await tx.widgetSource.findMany({ where: { id: { in: sourceIds } } }) : []
  if (input.widgets.some(widget => !sources.some(source => source.id === widget.sourceId && !source.revokedAt && source.permittedTypes.includes(widget.type)))) throw new ApiError('WIDGET_SOURCE_NOT_APPROVED', 'Every widget needs a current source approval for its type', 422)
  if (resolveScreenWidgets(input.widgets, sources, new Date()).length !== input.widgets.length) throw new ApiError('WIDGET_NOT_FRESH', 'Refresh expired or future-dated content before publishing', 422)
  for (const { displayId } of targets) await tx.screenOsConfiguration.upsert({ where: { displayId }, create: { displayId, widgets: input.widgets, revision: 1 }, update: { widgets: input.widgets, revision: { increment: 1 } } })
  await tx.displayCommand.createMany({ data: ids.map(displayId => ({ displayId, commandType: 'SYNC_MANIFEST', payload: { reason: 'SCREEN_OS_CONFIGURATION_CHANGED', ...(input.groupId ? { groupId: input.groupId } : {}) }, expiresAt: null })) })
  await tx.auditLog.createMany({ data: ids.map(displayId => ({ actorId: input.actor.userId, actorRole: input.actor.role, action: 'SCREEN_WIDGETS_PUBLISHED', entityType: 'Display', entityId: displayId, after: { ids: input.widgets.map(widget => widget.id), sourceIds, ...(input.groupId ? { groupId: input.groupId } : {}) }, requestId: input.requestId })) })
  return { saved: true, publishedScreens: ids.length }
}
