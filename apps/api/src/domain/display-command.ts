import { ApiError } from '../errors.js'

export type DisplayCommandRequest = { displayId: string; commandType: string; payload?: unknown }

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

export function sameDisplayCommandRequest(existing: DisplayCommandRequest, requested: DisplayCommandRequest): boolean {
  return existing.displayId === requested.displayId
    && existing.commandType === requested.commandType
    && stableJson(existing.payload) === stableJson(requested.payload)
}

export const DISPLAY_COMMAND_TTL_MS = 24 * 60 * 60_000
// A command whose response was lost is offered again after this. Players ignore ids they already hold.
export const DISPLAY_COMMAND_DELIVERY_LEASE_MS = 60_000

export const displayCommandTypes = ['SYNC_MANIFEST', 'REFRESH_MANIFEST', 'RESTART_PLAYER', 'HEALTH_CHECK', 'UNPAIR', 'TEMPORARY_DIM', 'WINDOW_SCHEDULE', 'PAUSE_PLAYBACK', 'RESUME_PLAYBACK', 'REBOOT_DEVICE', 'RETRIEVE_DIAGNOSTICS', 'CHECK_UPDATES', 'START_SESSION', 'STOP_SESSION'] as const
/** Sent by an operator. Unpairing, brightness and ride sessions have their own routes and rules. */
export const operatorCommandTypes = ['SYNC_MANIFEST', 'REFRESH_MANIFEST', 'HEALTH_CHECK', 'RESTART_PLAYER', 'PAUSE_PLAYBACK', 'RESUME_PLAYBACK', 'REBOOT_DEVICE', 'RETRIEVE_DIAGNOSTICS', 'CHECK_UPDATES'] as const
/** What every player released before screens listed their commands can do. */
const legacyCommandTypes: readonly string[] = ['SYNC_MANIFEST', 'REFRESH_MANIFEST', 'RESTART_PLAYER', 'HEALTH_CHECK', 'UNPAIR', 'TEMPORARY_DIM', 'WINDOW_SCHEDULE']

/** Whether the screen has said it can carry this out. The server queues nothing else for it. */
export const displaySupportsCommand = (supported: string[], type: string) => (supported.length ? supported : legacyCommandTypes).includes(type)
export const knownCommandTypes = (reported: string[] | undefined) => [...new Set(reported ?? [])].filter(type => (displayCommandTypes as readonly string[]).includes(type))

const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : undefined
const flag = (value: unknown) => typeof value === 'boolean' ? value : undefined
const label = (value: unknown) => typeof value === 'string' && /^[\w .:+/()-]{1,80}$/.test(value) ? value : undefined
const time = (value: unknown) => typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : undefined
const diagnosticFields: Record<string, (value: unknown) => unknown> = {
  collectedAt: time, appVersion: label, androidVersion: label, manufacturer: label, model: label, apiLevel: count,
  deviceOwner: flag, deviceManagementEnrolled: flag, bootCount: count, uptimeMs: count,
  networkType: label, validatedInternet: flag, storageFreeBytes: count, storageTotalBytes: count, memoryAvailableBytes: count, memoryLow: flag,
  manifestVersion: count, lastManifestSyncAt: time, playbackAuthorized: flag, advertisementShowing: flag, playbackPaused: flag, rideSessionOpen: flag,
  pendingProofs: count, quarantinedProofs: count, cachedAssets: count, cachedAssetBytes: count,
  recentErrors: value => Array.isArray(value) ? value.slice(0, 5).map(safeCommandError).filter(Boolean) : undefined,
}
/** Only these facts are kept from a screen's answer. Anything missing was not measured, and is left missing. */
export function commandResult(commandType: string, value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const fields = commandType === 'RETRIEVE_DIAGNOSTICS' ? diagnosticFields : commandType === 'CHECK_UPDATES' ? { updatesAvailable: count } : {}
  const kept = Object.entries(fields).flatMap(([key, read]) => { const safe = read((value as Record<string, unknown>)[key]); return safe === undefined ? [] : [[key, safe] as const] })
  return kept.length ? Object.fromEntries(kept) : undefined
}
/** Playlist syncs are queued by the system in volume; the command row is their record. Everything else is audited. */
export const auditsCommandOutcome = (type: string) => !['SYNC_MANIFEST', 'REFRESH_MANIFEST', 'UNPAIR'].includes(type)
export type DisplayCommandType = typeof displayCommandTypes[number]
export type DisplayCommandState = 'QUEUED' | 'DELIVERED' | 'RECEIVED' | 'PROCESSING' | 'ACKNOWLEDGED' | 'FAILED' | 'EXPIRED' | 'CANCELLED'

/** No outcome yet, in the order a command moves through them. */
export const DISPLAY_COMMAND_OPEN_STATES = ['QUEUED', 'DELIVERED', 'RECEIVED', 'PROCESSING'] satisfies DisplayCommandState[]
const openOrder = (state: string) => (DISPLAY_COMMAND_OPEN_STATES as string[]).indexOf(state)

/** A progress report that arrives after a later one, or after the outcome. It is answered but changes nothing. */
export function isLateCommandProgress(current: string, next: DisplayCommandState): boolean {
  if (openOrder(next) === -1) return false
  return ['ACKNOWLEDGED', 'FAILED'].includes(current) || openOrder(current) >= openOrder(next)
}

/**
 * A screen that was allowed to start a command before it was cancelled or timed out may already have carried it out.
 * Its outcome is then recorded as it happened. Asking to start is still refused, and a closed unpair stays closed.
 */
export function outcomeAfterClose(command: { commandType: string; startedAt: Date | null }, next: DisplayCommandState): boolean {
  return command.startedAt !== null && command.commandType !== 'UNPAIR' && ['ACKNOWLEDGED', 'FAILED'].includes(next)
}

export function commandExpiresAt(now = new Date()): Date {
  return new Date(now.getTime() + DISPLAY_COMMAND_TTL_MS)
}

export function isCommandExpired(expiresAt: Date | null | undefined, now = new Date()): boolean {
  return expiresAt != null && expiresAt.getTime() <= now.getTime()
}

export function commandBelongsToDevice(commandDisplayId: string, authenticatedDisplayId: string): boolean {
  return commandDisplayId === authenticatedDisplayId
}

export function commandStatusFromDeviceAck(status: 'RECEIVED' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'UNSUPPORTED'): DisplayCommandState {
  if (status === 'SUCCEEDED') return 'ACKNOWLEDGED'
  if (status === 'FAILED' || status === 'UNSUPPORTED') return 'FAILED'
  return status
}

export function assertCommandCanBeAcknowledged(current: string, next: DisplayCommandState): void {
  if (current === next) return
  if (current === 'QUEUED' && next === 'DELIVERED') return
  if (current === 'QUEUED' && next === 'CANCELLED') return
  if (['DELIVERED', 'RECEIVED', 'PROCESSING'].includes(current) && ['ACKNOWLEDGED', 'FAILED'].includes(next)) return
  if (current !== 'QUEUED' && openOrder(current) !== -1 && openOrder(next) > openOrder(current)) return
  throw new ApiError('COMMAND_STATE_CONFLICT', `Command cannot move from ${current} to ${next}`, 409)
}

export function sameIdempotentCommand(existing: { commandType: string; payload: unknown }, requested: { commandType: string; payload: unknown }): boolean {
  return existing.commandType === requested.commandType && JSON.stringify(existing.payload ?? null) === JSON.stringify(requested.payload ?? null)
}

export function safeCommandError(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const safe = value.replace(/[\r\n\t]+/g, ' ').replace(/(bearer\s+)[a-z0-9._~-]+/ig, '$1[redacted]').replace(/(token|secret|password|authorization)\s*[:=]\s*\S+/ig, '$1=[redacted]').slice(0, 240).trim()
  return safe || undefined
}
