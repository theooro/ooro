/**
 * Whether a play happened while the screen was authorized for the campaign, judged by when it played,
 * not when it was uploaded. A refused play is stored as evidence and counts for no advertiser, bill or driver.
 */
export type AuthorizationWindow = { validFrom: Date; validUntil: Date | null; campaignStartsAt?: Date | null; campaignEndsAt?: Date | null }

/** A window closes when the screen loses the campaign or the campaign's own dates run out. */
const closes = (window: AuthorizationWindow) => Math.min(window.validUntil?.getTime() ?? Infinity, window.campaignEndsAt?.getTime() ?? Infinity)
const opens = (window: AuthorizationWindow) => Math.max(window.validFrom.getTime() - CLOCK_SLACK_MS, window.campaignStartsAt?.getTime() ?? -Infinity)

/** How old an upload may be. Keep it at or below the proof retention period, so an archived proof cannot be billed twice. */
export function maxPlaybackAgeDays(env: Record<string, string | undefined> = process.env) {
  const days = Number(env.OORO_PROOF_MAX_AGE_DAYS ?? 30)
  return Number.isInteger(days) && days >= 1 && days <= 30 ? days : 30
}

const CLOCK_SLACK_MS = 2_000
const MAX_AHEAD_MS = 5 * 60_000

/** When delivery was last cut off before a play, or null if it never had been. */
export function cutoffBefore(windows: AuthorizationWindow[], at: number) {
  const ended = windows.map(closes).filter(end => end <= at)
  return ended.length ? Math.max(...ended) : null
}

export function playbackRefusal(windows: AuthorizationWindow[], startedAt: Date, now: Date, leaseMs: number, maxAgeDays: number) {
  const at = startedAt.getTime()
  if (at > now.getTime() + MAX_AHEAD_MS) return 'PLAYBACK_IN_FUTURE'
  if (at < now.getTime() - maxAgeDays * 86_400_000) return 'PLAYBACK_TOO_OLD'
  if (windows.some(window => at >= opens(window) && at < closes(window))) return null
  const cutoff = cutoffBefore(windows, at)
  if (cutoff === null) return 'NOT_AUTHORIZED_AT_PLAYBACK'
  // Within the lease the screen may honestly not have heard yet; kept distinct so that can be reviewed.
  return at < cutoff + leaseMs ? 'AUTHORIZATION_ENDED' : 'AUTHORIZATION_EXPIRED'
}
