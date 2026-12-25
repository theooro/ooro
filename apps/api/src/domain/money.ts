export function currencyFractionDigits(currency: string) {
  try { const digits = new Intl.NumberFormat('en', { style: 'currency', currency: currency.toUpperCase() }).resolvedOptions().maximumFractionDigits; if (digits === undefined) throw new Error('INVALID_CURRENCY'); return digits }
  catch { throw new Error('INVALID_CURRENCY') }
}

export function toMinorUnits(amount: string | number, currency: string) {
  if (typeof amount === 'number' && !Number.isFinite(amount)) throw new Error('INVALID_AMOUNT')
  const value = String(amount)
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value)
  if (!match) throw new Error('INVALID_AMOUNT')
  const digits = currencyFractionDigits(currency)
  const fraction = match[3] ?? ''
  if (fraction.length > digits && /[1-9]/.test(fraction.slice(digits))) throw new Error('AMOUNT_PRECISION_EXCEEDED')
  const scale = BigInt(10) ** BigInt(digits)
  const units = BigInt(match[2]) * scale + BigInt(fraction.slice(0, digits).padEnd(digits, '0') || '0')
  return match[1] ? -units : units
}

export function fromMinorUnits(amount: bigint, currency: string) {
  const digits = currencyFractionDigits(currency)
  const sign = amount < BigInt(0) ? '-' : ''
  const absolute = amount < BigInt(0) ? -amount : amount
  if (digits === 0) return `${sign}${absolute}`
  const scale = BigInt(10) ** BigInt(digits)
  const whole = absolute / scale
  const fraction = String(absolute % scale).padStart(digits, '0')
  return `${sign}${whole}.${fraction}`
}
