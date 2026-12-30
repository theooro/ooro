/**
 * Bounds how many bulk history uploads one process works on at once. A fleet returning from an outage
 * otherwise queues its whole backlog in front of heartbeats, commands and manifests. A refused upload
 * costs no database work, and the caller keeps its records and sends them again.
 */
export function uploadSlots(limit: number) {
  let busy = 0
  return {
    /** A release function, or null when the process already has as many uploads as it takes. */
    take(): (() => void) | null {
      if (busy >= limit) return null
      busy++
      let held = true
      return () => { if (held) { held = false; busy-- } }
    },
  }
}
/** Spread the retries, so refused callers do not all come back in the same second. */
export const retryAfterSeconds = (random = Math.random()) => 1 + Math.floor(random * 5)
