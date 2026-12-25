import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base32Decode, base32Encode, totpCode, verifyTotp } from './totp.js'

// RFC 6238 appendix B, SHA-1 secret, truncated to six digits.
const secret = base32Encode(Buffer.from('12345678901234567890'))

test('generates the published RFC 6238 codes', () => {
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
  assert.equal(base32Decode(secret).toString(), '12345678901234567890')
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [2000000000, '279037']] as const)
    assert.equal(totpCode(secret, Math.floor(seconds / 30)), code)
})

test('accepts one step of clock drift and returns the step for replay protection', () => {
  const now = new Date(1111111109_000), step = Math.floor(1111111109 / 30)
  assert.equal(verifyTotp(secret, totpCode(secret, step), now), step)
  assert.equal(verifyTotp(secret, totpCode(secret, step - 1), now), step - 1)
  assert.equal(verifyTotp(secret, totpCode(secret, step + 1), now), step + 1)
  assert.equal(verifyTotp(secret, totpCode(secret, step - 2), now), null)
  assert.equal(verifyTotp(secret, '12345', now), null)
})
