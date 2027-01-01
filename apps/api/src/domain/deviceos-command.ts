/** The DeviceOS agent polls every 15 minutes and Android may defer it, so a command lives for several polls. */
export const DEVICEOS_COMMAND_TTL_MS = 60 * 60_000

/** States with no outcome yet. Expired ones are closed; live ones are offered to the device again. */
export const DEVICEOS_OPEN_STATES = ['QUEUED', 'DELIVERED', 'RECEIVED', 'PROCESSING']

/** Set by the server when a command times out. The device's own answer may still replace these. */
export const DEVICEOS_EXPIRY_CODES = ['EXPIRED', 'EXPIRED_UNACKNOWLEDGED']

const PROGRESS = ['QUEUED', 'DELIVERED', 'RECEIVED', 'PROCESSING', 'PENDING_USER_ACTION']

/**
 * Whether an acknowledgement changes a command. A repeated or out-of-date one does not: the first
 * outcome stands, and a late progress report cannot move a command backwards.
 */
export function deviceOsAckApplies(current: { status: string; errorCode: string | null }, next: string): boolean {
  // Its own outcome may still replace a timeout, but asking to start must not bring the command back.
  if (current.status === 'FAILED' && DEVICEOS_EXPIRY_CODES.includes(current.errorCode ?? '')) return !['RECEIVED', 'PROCESSING'].includes(next)
  const from = PROGRESS.indexOf(current.status)
  if (from === -1) return false
  const to = PROGRESS.indexOf(next)
  return to === -1 || to > from
}
