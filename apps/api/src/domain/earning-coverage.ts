/** Half-open server-time intervals. Coverage is evidence, not permission to alter recorded money. */
export type EarningInterval = { from: number; to: number }

export function unionEarningIntervals(items: EarningInterval[]): EarningInterval[] {
  const result: EarningInterval[] = []
  for (const item of items.filter(span => Number.isFinite(span.from) && Number.isFinite(span.to) && span.to > span.from).sort((a, b) => a.from - b.from)) {
    const last = result.at(-1)
    if (last && item.from <= last.to) last.to = Math.max(last.to, item.to)
    else result.push({ ...item })
  }
  return result
}

export function uncreditedEarningIntervals(items: EarningInterval[], credited: EarningInterval[]): EarningInterval[] {
  const prior = unionEarningIntervals(credited)
  return unionEarningIntervals(items).flatMap(item => {
    const result: EarningInterval[] = []
    let from = item.from
    for (const old of prior) {
      if (old.to <= from) continue
      if (old.from >= item.to) break
      if (old.from > from) result.push({ from, to: Math.min(old.from, item.to) })
      from = Math.max(from, old.to)
      if (from >= item.to) break
    }
    if (from < item.to) result.push({ from, to: item.to })
    return result
  })
}

export function recordedEarningIntervals(metadata: unknown): EarningInterval[] | null {
  if (!metadata || typeof metadata !== 'object' || !('coverageVersion' in metadata) || metadata.coverageVersion !== 1 || !('coveredIntervals' in metadata) || !Array.isArray(metadata.coveredIntervals)) return null
  // Refuse malformed historical evidence rather than treating it as free time to pay again.
  if (metadata.coveredIntervals.length > 1000) return null
  const spans: EarningInterval[] = []
  for (const item of metadata.coveredIntervals) {
    if (!item || typeof item !== 'object' || !('from' in item) || !('to' in item) || typeof item.from !== 'string' || typeof item.to !== 'string') return null
    const from = Date.parse(item.from), to = Date.parse(item.to)
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return null
    spans.push({ from, to })
  }
  return unionEarningIntervals(spans)
}

export const earningIntervalMetadata = (spans: EarningInterval[]) => ({ coverageVersion: 1, coveredIntervals: unionEarningIntervals(spans).map(span => ({ from: new Date(span.from).toISOString(), to: new Date(span.to).toISOString() })) })
export const earningCoveredMinutes = (spans: EarningInterval[]) => Math.floor(unionEarningIntervals(spans).reduce((total, span) => total + span.to - span.from, 0) / 60_000)
