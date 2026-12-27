/**
 * Whether a play happened while the screen was authorized for the campaign, judged by when it played,
 * not when it was uploaded. A refused play is stored as evidence and counts for no advertiser, bill or driver.
 */
export type AuthorizationWindow = { validFrom: Date; validUntil: Date | null }

/** How old an upload may be. Keep it at or below the proof retention period, so an archived proof cannot be billed twice. */
export function maxPlaybackAgeDays(env: Record<string, string | undefined> = process.env) {
  const days = Number(env.OORO_PROOF_MAX_AGE_DAYS ?? 30)
  return Number.isInteger(days) && days >= 1 && days <= 30 ? days : 30
}

const CLOCK_SLACK_MS = 2_000
const MAX_AHEAD_MS = 5 * 60_000

export function playbackRefusal(windows: AuthorizationWindow[], startedAt: Date, now: Date, leaseMs: number, maxAgeDays: number) {
  const at = startedAt.getTime()
  if (at > now.getTime() + MAX_AHEAD_MS) return 'PLAYBACK_IN_FUTURE'
  if (at < now.getTime() - maxAgeDays * 86_400_000) return 'PLAYBACK_TOO_OLD'
  if (windows.some(window => at >= window.validFrom.getTime() - CLOCK_SLACK_MS && (!window.validUntil || at < window.validUntil.getTime()))) return null
  const ended = windows.flatMap(window => window.validUntil && window.validUntil.getTime() <= at ? [window.validUntil.getTime()] : [])
  if (!ended.length) return 'NOT_AUTHORIZED_AT_PLAYBACK'
  // Within the lease the screen may honestly not have heard yet; kept distinct so that can be reviewed.
  return at < Math.max(...ended) + leaseMs ? 'AUTHORIZATION_ENDED' : 'AUTHORIZATION_EXPIRED'
}
