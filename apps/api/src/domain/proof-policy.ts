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
