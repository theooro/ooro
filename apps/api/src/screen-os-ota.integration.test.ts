import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'
import { installerCapabilityFingerprint } from './domain/deviceos.js'

const enabled = process.env.OORO_SCREEN_OS_INTEGRATION_TESTS === 'true' && /^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):\d+\/ooro_test/.test(process.env.DATABASE_URL ?? '')
test.after(async () => { await app.close(); await prisma.$disconnect() })
test('self-update state and download eligibility honor device pause, bounded maintenance, and post-install health', { skip: !enabled }, async () => {
  const actor = await prisma.user.create({ data: { phone: `screen-ota-${randomUUID()}`, role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const token = (await issueTokens(actor.id, actor.role, undefined, { mfaVerifiedAt: new Date() })).accessToken
  const deviceToken = randomUUID()
  const display = await prisma.display.create({ data: { deviceId: randomUUID(), name: 'Synthetic OTA screen', state: 'READY' } })
  const identity = { agentVersionCode: 15n, manufacturer: 'Synthetic manufacturer', model: 'Synthetic model' }
  const capabilities = { deviceOwner: true, androidSdkInt: 35, buildFingerprint: 'synthetic-contract-test-only', installerCapabilities: { silentPackageInstallEligible: true } }
  const device = await prisma.managedDevice.create({ data: { displayId: display.id, enrollmentStatus: 'ENROLLED', ...identity, capabilities: { ...capabilities, installerCapabilityVerification: { verified: true, fingerprint: installerCapabilityFingerprint(capabilities, identity) } } } })
  await prisma.deviceCredential.create({ data: { managedDeviceId: device.id, credentialId: randomUUID(), tokenHash: hashSecret(deviceToken) } })
  const application = await prisma.managedApplication.create({ data: { packageName: 'com.ooro.screenplayer', displayName: 'Synthetic OTA eligibility fixture', allowed: true } })
  const release = await prisma.applicationRelease.create({ data: { applicationId: application.id, packageName: application.packageName, versionCode: 16n, versionName: 'synthetic-contract-only', minSdk: 26, targetSdk: 35, sha256: 'a'.repeat(64), certificateSha256: 'b'.repeat(64), sizeBytes: 4n, storageKey: `synthetic-unavailable-${randomUUID()}`, approvalStatus: 'APPROVED' } })
  const now = Date.now()
  const campaign = await prisma.deploymentCampaign.create({ data: { applicationId: application.id, releaseId: release.id, name: 'Synthetic bounded self-update', state: 'ACTIVE', targetingMode: 'DEVICES', cohortSeed: randomUUID(), createdBy: actor.id, maintenanceWindowStart: new Date(now - 300000), maintenanceWindowEnd: new Date(now + 600000) } })
  const target = await prisma.deploymentTarget.create({ data: { campaignId: campaign.id, managedDeviceId: device.id, state: 'ASSIGNED' } })
  const state = () => app.inject({ method: 'GET', url: '/api/deviceos/state', headers: { authorization: `Bearer ${deviceToken}` } })
  const download = () => app.inject({ method: 'GET', url: `/api/deviceos/releases/${release.id}/download-url`, headers: { authorization: `Bearer ${deviceToken}` } })
  const setControls = (updatesPaused: boolean, start: string | null, end: string | null) => app.inject({ method: 'PUT', url: `/api/admin/displays/${display.id}/screen-os/update-controls`, headers: { authorization: `Bearer ${token}` }, payload: { updatesPaused, maintenanceWindowStart: start, maintenanceWindowEnd: end } })
  try {
    assert.deepEqual((await state()).json().data.targets, [])
    assert.equal((await download()).statusCode, 409)
    const start = new Date(now - 60000).toISOString(), end = new Date(now + 120000).toISOString()
    const saved = await setControls(false, start, end)
    assert.equal(saved.statusCode, 200, saved.body)
    const eligible = await state()
    assert.equal(eligible.statusCode, 200, eligible.body)
    assert.equal(eligible.json().data.targets[0].id, target.id)
    assert.equal(eligible.json().data.targets[0].campaign.maintenanceWindowStart, start)
    assert.equal(eligible.json().data.targets[0].campaign.maintenanceWindowEnd, end)
    await setControls(true, start, end)
    assert.deepEqual((await state()).json().data.targets, [])
    assert.equal((await download()).statusCode, 409)
    await prisma.deploymentTarget.update({ where: { id: target.id }, data: { state: 'HEALTH_CHECK' } })
    assert.equal((await state()).json().data.targets[0].id, target.id, 'pausing must not hide already installed health reconciliation')
    await prisma.deploymentTarget.update({ where: { id: target.id }, data: { state: 'ASSIGNED' } })
    await setControls(false, new Date(now - 120000).toISOString(), new Date(now - 60000).toISOString())
    assert.deepEqual((await state()).json().data.targets, [])
    assert.equal((await download()).statusCode, 409)
    // A self-update changes the reported version, which voids installer verification. The device must
    // still get its target back to report health, but an unverified device is never offered an install.
    await prisma.managedDevice.update({ where: { id: device.id }, data: { agentVersionCode: 16n } })
    for (const delivered of ['INSTALLING', 'INSTALLED', 'HEALTH_CHECK'] as const) {
      await prisma.deploymentTarget.update({ where: { id: target.id }, data: { state: delivered } })
      assert.equal((await state()).json().data.targets[0]?.id, target.id, `an updated player must be able to confirm ${delivered}`)
    }
    for (const offered of ['ASSIGNED', 'DOWNLOADING', 'RETRY_WAIT'] as const) {
      await prisma.deploymentTarget.update({ where: { id: target.id }, data: { state: offered } })
      assert.deepEqual((await state()).json().data.targets, [], `${offered} needs verification again`)
    }
    await prisma.managedDevice.update({ where: { id: device.id }, data: { agentVersionCode: 14n } })
    await prisma.deploymentTarget.update({ where: { id: target.id }, data: { state: 'INSTALLING' } })
    assert.deepEqual((await state()).json().data.targets, [], 'an unverified device on another version gets nothing to install')
  } finally {
    await prisma.deploymentCampaign.delete({ where: { id: campaign.id } })
    await prisma.applicationRelease.delete({ where: { id: release.id } })
    await prisma.managedApplication.delete({ where: { id: application.id } })
    await prisma.display.delete({ where: { id: display.id } })
    await prisma.user.delete({ where: { id: actor.id } })
  }
})
