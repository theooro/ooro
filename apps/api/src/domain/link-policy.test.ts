import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { linkEnabled, validateLinkTiming } from './link-policy.js'
import type { LinkEnvelope } from './link-protocol.js'

const now = Date.parse('2026-12-30T00:00:00Z')
const message = (changes: Partial<LinkEnvelope> = {}): LinkEnvelope => ({ v: 1, eid: randomUUID(), typ: 'HEARTBEAT', obs: now, exp: now + 60_000, seq: 0, boot: randomUUID(), gid: randomUUID(), sealed: 'test', ...changes })
test('Link remains explicitly disabled in every unspecified environment', () => {
  for (const value of [undefined, '', 'false', 'TRUE', '1']) assert.equal(linkEnabled({ OORO_LINK_ENABLED: value }), false)
  assert.equal(linkEnabled({ OORO_LINK_ENABLED: 'true' }), true)
})
test('messages must fit an existing bounded assignment grant and supported traffic class', () => {
  const end = new Date(now + 3_600_000)
  assert.doesNotThrow(() => validateLinkTiming(message(), end, now))
  for (const invalid of [message({ gid: null }), message({ typ: 'BANK_DETAILS' }), message({ exp: now }), message({ exp: now + 3_600_001 }), message({ obs: now + 300_001, exp: now + 360_001 })])
    assert.throws(() => validateLinkTiming(invalid, end, now))
})
