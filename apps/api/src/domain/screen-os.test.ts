import test from 'node:test'
import assert from 'node:assert/strict'
import { issueTechnicianGrant, openTechnicianSecret, resolveScreenWidgets, screenUpdateAllowed, screenWidgetsSchema, sealTechnicianSecret, technicianCode, technicianRecoveryEntry } from './screen-os.js'

const now = new Date('2026-12-28T12:00:00Z')
const sourceId = '11111111-1111-4111-8111-111111111111'
const sources = [{ id: sourceId, permittedTypes: ['WEATHER', 'ANNOUNCEMENT', 'CLOCK', 'DRIVER_INFO'], revokedAt: null }]
const weather = { id: 'weather', type: 'WEATHER', title: 'Source snapshot', sourceId, lines: ['Approved provider observation'], updatedAt: '2026-12-28T11:55:00Z', validUntil: '2026-12-28T12:05:00Z' }

test('technician wire code matches the final APK test vector', () => {
  assert.equal(technicianCode(Buffer.from('12345678901234567890123456789012'), 1800000000), '54337846')
  assert.equal(technicianCode(Buffer.from('12345678901234567890123456789012'), 1800000599), '54337846')
})
test('technician provisioning uses unique screen secrets, salted recovery and display-bound encryption', () => {
  const a = issueTechnicianGrant(), b = issueTechnicianGrant()
  assert.equal(a.secret.length, 32)
  assert.notDeepEqual(a.secret, b.secret)
  assert.equal(new Set(a.codes).size, 5)
  assert.ok(a.codes.every(code => code.length >= 12))
  for (const [index, entry] of a.recovery.entries()) assert.equal(entry, technicianRecoveryEntry(a.codes[index]!, entry.split(':')[0]!))
  const sealed = sealTechnicianSecret(a.secret, 'test-only-key', 'screen-one')
  assert.ok(!sealed.includes(a.secret.toString('base64')))
  assert.deepEqual(openTechnicianSecret(sealed, 'test-only-key', 'screen-one'), a.secret)
  assert.throws(() => openTechnicianSecret(sealed, 'test-only-key', 'screen-two'))
  assert.throws(() => openTechnicianSecret(sealed, 'wrong-key', 'screen-one'))
})
test('fresh approved content ships without source metadata and expires at its boundary', () => {
  assert.equal(screenWidgetsSchema.safeParse([weather]).success, true)
  const delivered = resolveScreenWidgets([weather], sources, now)
  assert.equal(delivered.length, 1)
  assert.equal(resolveScreenWidgets([{ ...weather, validUntil: '2026-12-28T13:00:00Z' }], sources, now)[0]!.validUntil, '2026-12-28T12:10:00.000Z')
  assert.equal('sourceId' in delivered[0]!, false)
  assert.deepEqual(resolveScreenWidgets([weather], sources, new Date(weather.validUntil)), [])
  assert.deepEqual(resolveScreenWidgets([{ ...weather, updatedAt: '2026-12-28T12:05:01Z', validUntil: '2026-12-28T13:00:00Z' }], sources, now), [])
  assert.deepEqual(resolveScreenWidgets([weather], [{ ...sources[0]!, maxAgeSeconds: 60 }], now), [])
  assert.deepEqual(resolveScreenWidgets([weather], [], now), [])
  assert.deepEqual(resolveScreenWidgets([weather], [{ ...sources[0]!, revokedAt: now }], now), [])
  assert.deepEqual(resolveScreenWidgets([weather], [{ ...sources[0]!, permittedTypes: ['CLOCK'] }], now), [])
})
test('bad individual provider snapshots cannot suppress other valid cards', () => {
  assert.equal(resolveScreenWidgets([null, weather, { ...weather, title: 'x'.repeat(61) }], sources, now).length, 1)
  assert.deepEqual(resolveScreenWidgets({}, sources, now), [])
  assert.equal(screenWidgetsSchema.safeParse([{ ...weather, updatedAt: undefined }]).success, false)
  assert.equal(screenWidgetsSchema.safeParse(Array.from({ length: 13 }, (_, id) => ({ ...weather, id: String(id) }))).success, false)
  assert.equal(screenWidgetsSchema.safeParse([weather, weather]).success, false)
  assert.equal(screenWidgetsSchema.safeParse([{ ...weather, qrUrl: 'http://example.com' }]).success, false)
  assert.equal(screenWidgetsSchema.safeParse([{ ...weather, qrUrl: 'https://localhost/path' }]).success, false)
  assert.equal(screenWidgetsSchema.safeParse([{ ...weather, type: 'DRIVER_INFO', lines: ['Call +91 9876543210'] }]).success, false)
  assert.equal(screenWidgetsSchema.safeParse([{ ...weather, showFrom: '25:00' }]).success, false)
})
test('clock and editorial announcements may omit dates, daily windows must be paired', () => {
  assert.equal(screenWidgetsSchema.safeParse([{ id: 'clock', type: 'CLOCK', title: 'Clock', sourceId, lines: [] }]).success, true)
  assert.equal(screenWidgetsSchema.safeParse([{ ...weather, type: 'ANNOUNCEMENT', updatedAt: undefined, validUntil: undefined }]).success, true)
  assert.equal(screenWidgetsSchema.safeParse([{ ...weather, showFrom: '22:00', showUntil: '06:00' }]).success, true)
  assert.equal(screenWidgetsSchema.safeParse([{ ...weather, showFrom: '22:00' }]).success, false)
})
test('self-update eligibility fails closed without a complete explicit device maintenance window', () => {
  const controls = { updatesPaused: false, maintenanceWindowStart: new Date('2026-12-28T11:00:00Z'), maintenanceWindowEnd: new Date('2026-12-28T13:00:00Z') }
  assert.equal(screenUpdateAllowed(null, now), false)
  assert.equal(screenUpdateAllowed({ ...controls, maintenanceWindowEnd: null }, now), false)
  assert.equal(screenUpdateAllowed(controls, now), true)
  assert.equal(screenUpdateAllowed(controls, controls.maintenanceWindowStart), true)
  assert.equal(screenUpdateAllowed(controls, controls.maintenanceWindowEnd), false)
  assert.equal(screenUpdateAllowed({ ...controls, updatesPaused: true }, now), false)
})
