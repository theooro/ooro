import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'
import { config } from './config.js'
import { openTechnicianSecret, technicianCode } from './domain/screen-os.js'

const enabled = process.env.OORO_SCREEN_OS_INTEGRATION_TESTS === 'true' && /^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):\d+\/ooro_test/.test(process.env.DATABASE_URL ?? '')
test.after(async () => { await app.close(); await prisma.$disconnect() })

test('Screen OS contracts: unified enrollment, technician scope, approved widgets, expiry, telemetry, update controls and recovery', { skip: !enabled }, async () => {
  const owner = await prisma.user.create({ data: { phone: `screen-os-${randomUUID()}`, role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const tech = await prisma.user.create({ data: { phone: `screen-os-${randomUUID()}`, role: 'OPERATIONS', accountStatus: 'ACTIVE' } })
  const stranger = await prisma.user.create({ data: { phone: `screen-os-${randomUUID()}`, role: 'OPERATIONS', accountStatus: 'ACTIVE' } })
  const ownerToken = (await issueTokens(owner.id, owner.role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const techToken = (await issueTokens(tech.id, tech.role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const strangerToken = (await issueTokens(stranger.id, stranger.role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const deviceToken = `screen-os-${randomUUID()}`
  const display = await prisma.display.create({ data: { deviceId: `screen-os-${randomUUID()}`, name: 'Synthetic Screen OS', state: 'READY', deviceTokenHash: hashSecret(deviceToken), supportsDeliveryQuota: true, supportsSponsoredSlot: true, appVersion: '0.3.5-rc.6' } })
  const second = await prisma.display.create({ data: { deviceId: `screen-os-${randomUUID()}`, name: 'Other synthetic screen', state: 'READY', deviceTokenHash: hashSecret(`other-${deviceToken}`), supportsDeliveryQuota: true } })
  const call = (url: string, method: 'GET' | 'POST' | 'PUT' = 'GET', payload?: object, token = ownerToken) => app.inject({ method, url, ...(payload ? { payload } : {}), headers: { authorization: `Bearer ${token}` } })
  const base = `/api/admin/displays/${display.id}/screen-os`
  let sourceId: string | undefined
  try {
    await prisma.display.update({ where: { id: second.id }, data: { state: 'UNPAIRED' } })
    const legacyCode = 'LEGACY-' + randomUUID().slice(0, 8).toUpperCase()
    await prisma.displayPairingCode.create({ data: { displayId: second.id, codeHash: hashSecret(legacyCode), codeLast4: legacyCode.slice(-4), purpose: 'DEVICEOS', expiresAt: new Date(Date.now() + 60000) } })
    const legacyEnroll = await app.inject({ method: 'POST', url: '/api/deviceos/enroll', payload: { pairingCode: legacyCode } })
    assert.equal(legacyEnroll.statusCode, 200, legacyEnroll.body)
    const enrollment = await call('/api/deviceos/enroll', 'POST', { agentVersionName: '0.3.5-rc.6', agentVersionCode: 15 }, deviceToken)
    assert.equal(enrollment.statusCode, 200, enrollment.body)
    const managedId = enrollment.json().data.managedDeviceId
    const managedToken = enrollment.json().data.deviceToken
    assert.equal((await call('/api/deviceos/state', 'GET', undefined, managedToken)).statusCode, 200)
    assert.equal((await call('/api/deviceos/state', 'GET', undefined, deviceToken)).statusCode, 401)
    const pending = await prisma.deviceOsCommand.createManyAndReturn({ data: ['QUEUED', 'DELIVERED', 'RECEIVED', 'PROCESSING', 'PENDING_USER_ACTION'].map(status => ({ managedDeviceId: managedId, commandType: 'SYNC_NOW', packageName: 'com.ooro.screenplayer', status })) })
    const reenrollment = await call('/api/deviceos/enroll', 'POST', {}, deviceToken)
    assert.equal(reenrollment.statusCode, 200, reenrollment.body)
    assert.equal((await call('/api/deviceos/state', 'GET', undefined, managedToken)).statusCode, 401)
    assert.equal(await prisma.deviceOsCommand.count({ where: { id: { in: pending.map(row => row.id) }, status: 'CANCELLED', errorCode: 'DEVICE_REENROLLED' } }), 5)
    const provision = await call(base + '/technician', 'POST', { enabled: true, technicianUserIds: [tech.id] })
    assert.equal(provision.statusCode, 200, provision.body)
    assert.equal(provision.headers['cache-control'], 'no-store')
    assert.equal(provision.json().data.recoveryCodes.length, 5)
    const row = await prisma.screenOsConfiguration.findUniqueOrThrow({ where: { displayId: display.id } })
    const secret = openTechnicianSecret(row.technicianSecretCiphertext!, config.documentStorageKey, display.id)
    const reveal = await call(base + '/technician/code', 'POST', {}, techToken)
    assert.equal(reveal.statusCode, 200, reveal.body)
    assert.equal(reveal.json().data.code, technicianCode(secret, Math.floor(Date.now() / 1000)))
    assert.equal((await call(base + '/technician/code', 'POST', {}, strangerToken)).statusCode, 403)
    assert.equal((await call(`/api/admin/displays/${second.id}/screen-os/technician/code`, 'POST', {}, techToken)).statusCode, 404)
    assert.equal(await prisma.auditLog.count({ where: { entityId: display.id, actorId: tech.id, action: 'SCREEN_TECHNICIAN_CODE_VIEWED' } }), 1)
    const inspect = await call(base)
    assert.equal(inspect.statusCode, 200)
    assert.equal(inspect.body.includes(secret.toString('base64')), false)
    assert.equal(inspect.body.includes(row.technicianSecretCiphertext!), false)
    let manifest = await call('/api/device/manifest', 'GET', undefined, deviceToken)
    assert.equal(manifest.statusCode, 200, manifest.body)
    assert.equal(manifest.json().data.technicianAccess.secret, secret.toString('base64'))
    const version = manifest.json().data.version
    const source = await call('/api/admin/widget-sources', 'POST', { name: 'Synthetic editorial fixture', sourceUrl: 'https://example.com/editorial', permittedTypes: ['ANNOUNCEMENT', 'WEATHER', 'LOST_ITEM', 'SUPPORT', 'BRIGHTNESS'], approvalEvidence: 'Disposable test authorization; never a live content provider.' })
    assert.equal(source.statusCode, 200, source.body)
    sourceId = source.json().data.id
    const weather = { id: 'weather', type: 'WEATHER', sourceId, title: 'Synthetic weather fixture', lines: ['Disposable contract data only'], updatedAt: new Date(Date.now() - 60_000).toISOString(), validUntil: new Date(Date.now() + 60_000).toISOString() }
    const save = await call(base + '/widgets', 'PUT', { revision: row.revision, widgets: [weather] })
    assert.equal(save.statusCode, 200, save.body)
    assert.equal((await call(base + '/widgets', 'PUT', { revision: row.revision, widgets: [] })).statusCode, 409)
    manifest = await call('/api/device/manifest', 'GET', undefined, deviceToken)
    assert.notEqual(manifest.json().data.version, version)
    assert.equal(manifest.json().data.widgets[0].id, 'weather')
    assert.equal('sourceId' in manifest.json().data.widgets[0], false)
    const freshVersion = manifest.json().data.version
    await prisma.screenOsConfiguration.update({ where: { displayId: display.id }, data: { widgets: [{ ...weather, validUntil: new Date(Date.now() - 1).toISOString() }] } })
    manifest = await call('/api/device/manifest', 'GET', undefined, deviceToken)
    assert.deepEqual(manifest.json().data.widgets, [])
    assert.notEqual(manifest.json().data.version, freshVersion)
    const passengerWidgets = ['LOST_ITEM', 'SUPPORT', 'BRIGHTNESS'].map(type => ({ ...weather, id: type, type }))
    await prisma.screenOsConfiguration.update({ where: { displayId: display.id }, data: { widgets: passengerWidgets } })
    manifest = await call('/api/device/manifest', 'GET', undefined, deviceToken)
    assert.equal(manifest.statusCode, 200, manifest.body)
    assert.equal(manifest.json().data.widgets.length, 2, 'brightness needs an active driver shift; lost item and support do not')
    const link = new URL(manifest.json().data.widgets[0].qrUrl)
    const params = new URLSearchParams(link.hash.slice(1))
    assert.equal(link.pathname, '/passenger')
    const passengerToken = params.get('token')!
    assert.equal(passengerToken.length, 64)
    assert.notEqual(passengerToken, deviceToken)
    assert.equal((await call('/api/device/manifest', 'GET', undefined, passengerToken)).statusCode, 401)
    const again = await call('/api/device/manifest', 'GET', undefined, deviceToken)
    assert.equal(again.json().data.version, manifest.json().data.version)
    const submitted = await call('/api/v1/passenger', 'POST', { token: passengerToken, description: 'Disposable test report', contact: 'synthetic contact' })
    assert.equal(submitted.statusCode, 200, submitted.body)
    assert.equal((await call('/api/v1/passenger', 'POST', { token: passengerToken, description: 'Replay', contact: 'synthetic contact' })).statusCode, 404)
    const issued = await call('/api/v1/device/passenger', 'POST', { action: 'ISSUE' }, deviceToken)
    assert.equal(issued.statusCode, 200, issued.body)
    assert.ok(issued.json().data.url.includes('/passenger#token='))
    const heartbeat = await call('/api/device/heartbeat', 'POST', { widthPx: 1920, heightPx: 1080, densityDpi: 160, orientation: 'LANDSCAPE', temperature: 79 }, deviceToken)
    assert.equal(heartbeat.statusCode, 200, heartbeat.body)
    const hb = await prisma.displayHeartbeat.findFirstOrThrow({ where: { displayId: display.id }, orderBy: { receivedAt: 'desc' } })
    assert.equal(hb.widthPx, 1920); assert.equal(hb.heightPx, 1080); assert.equal(hb.temperature, 79)
    const interrupted = ['UNKNOWN_POWER_LOSS', 'UNKNOWN_PROCESS_DEATH'].map(failureReason => ({ eventId: randomUUID(), failureReason, success: false, actualDuration: 0, expectedDuration: 10, startedAt: new Date().toISOString() }))
    const proof = await call('/api/device/proof-of-play', 'POST', { events: interrupted }, deviceToken)
    assert.equal(proof.statusCode, 200, proof.body)
    assert.equal(await prisma.proofOfPlay.count({ where: { proofId: { in: interrupted.map(event => event.eventId) }, status: 'FAILED', playbackCompleted: false } }), 2)
    const health = await call(base + '/health')
    assert.equal(health.statusCode, 200, health.body)
    assert.equal(health.json().data.interruptedProofs, 2)
    assert.equal(health.json().data.playbackFailures, 0)
    const controls = await call(base + '/update-controls', 'PUT', { updatesPaused: true, maintenanceWindowStart: null, maintenanceWindowEnd: null })
    assert.equal(controls.statusCode, 200, controls.body)
    assert.equal((await call(base + '/update-controls', 'PUT', { updatesPaused: false, maintenanceWindowStart: new Date().toISOString(), maintenanceWindowEnd: null })).statusCode, 422)
    const auditPayload = { eventId: randomUUID(), outcome: 'GRANTED', occurredAt: new Date().toISOString(), usedRecoveryEntry: row.technicianRecovery[0] }
    assert.equal((await call('/api/device/technician-audit', 'POST', auditPayload, deviceToken)).statusCode, 200)
    assert.equal((await call('/api/device/technician-audit', 'POST', auditPayload, deviceToken)).statusCode, 200)
    assert.equal((await prisma.screenOsConfiguration.findUniqueOrThrow({ where: { displayId: display.id } })).technicianRecovery.length, 4)
    await call(base + '/technician', 'POST', { enabled: false, technicianUserIds: [] })
    manifest = await call('/api/device/manifest', 'GET', undefined, deviceToken)
    assert.equal(manifest.json().data.technicianAccess.secret, '')
    assert.equal((await call('/api/admin/widget-sources/' + sourceId + '/revoke', 'POST', {})).statusCode, 200)
    assert.equal((await call(base + '/widgets', 'PUT', { revision: (await prisma.screenOsConfiguration.findUniqueOrThrow({ where: { displayId: display.id } })).revision, widgets: [weather] })).statusCode, 422)
  } finally {
    await prisma.playbackEvent.deleteMany({ where: { displayId: display.id } })
    await prisma.proofOfPlay.deleteMany({ where: { displayId: display.id } })
    await prisma.passengerAction.deleteMany({ where: { displayId: { in: [display.id, second.id] } } })
    await prisma.display.deleteMany({ where: { id: { in: [display.id, second.id] } } })
    if (sourceId) await prisma.widgetSource.delete({ where: { id: sourceId } })
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, tech.id, stranger.id] } } })
  }
})
