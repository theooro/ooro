/** Ride earning rates. Configuration, not code: the values in force are recorded on every entry. */
export type EarningRule = { version: string; baseMinor: bigint; perMinuteMinor: bigint }

export function earningRule(env: Record<string, string | undefined> = process.env): EarningRule {
  if (!env.OORO_EARNING_RULE) return { version: 'default-1', baseMinor: 800n, perMinuteMinor: 100n }
  const input = JSON.parse(env.OORO_EARNING_RULE) as { version?: unknown; baseMinor?: unknown; perMinuteMinor?: unknown }
  const amount = (value: unknown) => { if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error('OORO_EARNING_RULE amounts are whole paise, not negative'); return BigInt(value as number) }
  if (typeof input.version !== 'string' || !input.version) throw new Error('OORO_EARNING_RULE needs a version')
  return { version: input.version, baseMinor: amount(input.baseMinor), perMinuteMinor: amount(input.perMinuteMinor) }
}

/** Nothing without a verified play; the base and whole verified minutes otherwise. */
export const rideEarning = (rule: EarningRule, verifiedSeconds: number) =>
  verifiedSeconds > 0 ? rule.baseMinor + BigInt(Math.floor(verifiedSeconds / 60)) * rule.perMinuteMinor : 0n
