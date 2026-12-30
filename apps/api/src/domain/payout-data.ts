/** Payout account details, readable only by Finance. Without a key they are not kept, and cannot be paid. */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

const key = () => {
  const secret = process.env.OORO_PAYOUT_DATA_KEY
  return secret && secret.length >= 32 ? createHash('sha256').update(secret).digest() : null
}

export function sealPayoutValue(value: string) {
  const secret = key()
  if (!secret) return null
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', secret, iv)
  const sealed = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return `enc1:${Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64')}`
}

export function openPayoutValue(stored: string) {
  const secret = key()
  if (!secret || !stored.startsWith('enc1:')) return null
  const raw = Buffer.from(stored.slice(5), 'base64'), decipher = createDecipheriv('aes-256-gcm', secret, raw.subarray(0, 12))
  decipher.setAuthTag(raw.subarray(12, 28))
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
}

export const validPayoutValue = (type: 'UPI' | 'BANK', value: string) => type === 'UPI'
  ? /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.]{1,63}$/.test(value)
  // Account number and IFSC, in either order.
  : /^(?:\d{9,18}[ :/-]?[A-Z]{4}0[A-Z0-9]{6}|[A-Z]{4}0[A-Z0-9]{6}[ :/-]?\d{9,18})$/i.test(value)
