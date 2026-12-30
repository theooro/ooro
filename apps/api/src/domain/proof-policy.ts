export function canonicalProofId(proofId?: string, eventId?: string) {
  return proofId ?? eventId ?? null
}

export function canonicalProofStatus(completed: boolean, actualDuration: number | undefined, expectedDuration: number, timingVerified = true) {
  if (!completed) return 'FAILED'
  if (!timingVerified) return 'UNVERIFIED_TIME'
  return (actualDuration ?? 0) >= Math.floor(expectedDuration * 0.9) ? 'VALID' : 'PARTIAL'
}

export function proofIdentityBelongsToDisplay(existingDisplayId: string | null | undefined, authenticatedDisplayId: string) {
  return !existingDisplayId || existingDisplayId === authenticatedDisplayId
}

/** Interrupted attempts remain evidence, never completed or billable plays. */
export function proofPlaybackCompleted(completed: boolean | undefined, success: boolean | undefined, failureReason: string | undefined) {
  if (failureReason === 'UNKNOWN_POWER_LOSS' || failureReason === 'UNKNOWN_PROCESS_DEATH') return false
  return completed ?? success ?? false
}


/** Integer playback seconds may round elapsed milliseconds, but cannot exceed that observation. */
export function proofDurationFitsElapsed(startedAt: Date, endedAt: Date | undefined, actualDuration: number | undefined) {
  if (!Number.isFinite(+startedAt)) return false
  // Older players omitted the end timestamp; keep their delivery contract compatible.
  if (!endedAt) return true
  const elapsed = +endedAt - +startedAt
  return Number.isFinite(elapsed) && elapsed >= 0 && (actualDuration === undefined || actualDuration <= Math.round(elapsed / 1000))
}

/** Money needs a measured interval. A claim with no end timestamp proves no payable time. */
export function payableProofSeconds(startedAt: Date, endedAt: Date | null, actualDuration: number | null, creativeSeconds: number) {
  if (!endedAt || actualDuration === null) return 0
  const elapsed = (+endedAt - +startedAt) / 1000
  if (![elapsed, actualDuration, creativeSeconds].every(Number.isFinite)) return 0
  return Math.max(0, Math.min(elapsed, actualDuration, creativeSeconds))
}
