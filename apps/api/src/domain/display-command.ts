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

export const displayCommandTypes = ['SYNC_MANIFEST', 'REFRESH_MANIFEST', 'RESTART_PLAYER', 'HEALTH_CHECK', 'UNPAIR'] as const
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
