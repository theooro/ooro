/**
 * Statuses that may only be entered from particular ones. Resuming a paused campaign needs no new
 * approval, so only a delivering campaign may be paused.
 */
const ENTERED_FROM: Record<string, string[]> = {
  ACTIVE: ['APPROVED', 'ACTIVE', 'PAUSED'],
  PAUSED: ['ACTIVE', 'PAUSED'],
}

export const canBecome = (from: string, to: string) => ENTERED_FROM[to]?.includes(from) ?? true
