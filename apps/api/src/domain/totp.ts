import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

// RFC 6238 with the parameters every authenticator app supports: SHA-1, six digits, 30 seconds.
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export const base32Encode = (value: Buffer) => {
  let bits = ''
  for (const byte of value) bits += byte.toString(2).padStart(8, '0')
  return (bits.match(/.{1,5}/g) ?? []).map((chunk) => alphabet[parseInt(chunk.padEnd(5, '0'), 2)]).join('')
}
export const base32Decode = (value: string) => {
  let bits = ''
  for (const char of value) bits += alphabet.indexOf(char).toString(2).padStart(5, '0')
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)))
}
export const createTotpSecret = () => base32Encode(randomBytes(20))
export function totpCode(secret: string, step: number) {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest()
  const offset = digest[digest.length - 1]! & 15
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
/** Returns the matched time step, so the caller can refuse to accept it twice. */
export function verifyTotp(secret: string, code: string, now = new Date()) {
  if (!/^\d{6}$/.test(code)) return null
  const current = Math.floor(now.getTime() / 30_000)
  for (const step of [current, current - 1, current + 1])
    if (timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))) return step
  return null
}
