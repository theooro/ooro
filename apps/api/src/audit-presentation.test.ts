import assert from 'node:assert/strict'
import test from 'node:test'
import { auditActionLabel, redactAuditPayload } from './domain/audit-presentation.js'

test('event identifiers have readable labels and unknown ones fall back safely', () => {
  assert.equal(auditActionLabel('ADMIN_MFA_ENROLLED'), 'Administrator enabled MFA')
  assert.equal(auditActionLabel('DEVICEOS_ENROLLMENT_CODE_ISSUED'), 'Device enrollment code issued')
  assert.equal(auditActionLabel('CAMPAIGN_LAYOUT_UPDATED'), 'Campaign layout updated')
  assert.equal(auditActionLabel('HIRING_HR_ACCESS_GRANTED'), 'HR access granted')
  assert.equal(auditActionLabel('BANK_BENEFICIARY_VERIFIED'), 'Bank beneficiary verified')
  assert.equal(auditActionLabel('SOME_NEW_QR_THING'), 'Some new QR thing')
  assert.equal(auditActionLabel(''), 'Unknown event')
  assert.equal(auditActionLabel('constructor'), 'Constructor')
})

test('payload redaction withholds secrets, personal data and unrecognised free text', () => {
  const id = '3f2b8a10-1111-4222-8333-944455556666'
  const input = {
    password: 'hunter2hunter2', passwordHash: '$argon2id$abc', refreshToken: 'eyJhbGciOi.payload.sig', enrollmentCode: 'ABCD-EFGH', totpSecret: 'JBSWY3DPEHPK3PXP',
    recoveryCodes: ['aaaa-bbbb'], idempotencyKey: 'key-123456789', email: 'person@example.test', phone: '+919999999999', resume: 'resume text',
    note: 'free text that may hold anything', wifi: { ssid: 'office', passphrase: 'letmein' }, status: 'APPROVED', role: 'person@example.test',
    campaignId: id, priority: 3, enabled: true, changedFields: ['title', 'summary'], effectiveFrom: '2026-01-01T00:00:00.000Z', nothing: null,
  }
  const output = redactAuditPayload(input) as Record<string, unknown>
  const text = JSON.stringify(output)
  for (const secret of ['hunter2', 'argon2', 'eyJhbGci', 'ABCD-EFGH', 'JBSWY3DP', 'aaaa-bbbb', 'key-123456789', 'person@example', '9999999999', 'resume text', 'free text', 'letmein', 'office']) assert.equal(text.includes(secret), false, secret)
  assert.equal(output.status, 'APPROVED')
  assert.equal(output.campaignId, id)
  assert.equal(output.priority, 3)
  assert.equal(output.enabled, true)
  assert.deepEqual(output.changedFields, ['title', 'summary'])
  assert.equal(output.effectiveFrom, '2026-01-01T00:00:00.000Z')
  assert.equal(output.nothing, null)
  assert.equal(redactAuditPayload('a bare string'), '[redacted]')
  assert.equal(redactAuditPayload(null), null)
})
