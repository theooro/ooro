import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'

const databaseUrl = process.env.DATABASE_URL ?? ''
const enabled = process.env.OORO_DEVICEOS_INTEGRATION_TESTS === 'true'
  && /ooro_test/.test(databaseUrl)
  && (/host=\/tmp\/ooro-deviceos-/.test(databaseUrl) || (process.env.OORO_DEVICEOS_ALLOW_DISPOSABLE_TCP_DB === 'true' && /@127\.0\.0\.1:\d+\//.test(databaseUrl)))

test('DeviceOS PostgreSQL integration: enrollment, scoping, authorization, and revocation', { skip: !enabled }, async () => {
  const admin = await prisma.user.create({ data: { phone: `deviceos-admin-${randomUUID()}`, role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })
  const regularAdmin = await prisma.user.create({ data: { phone: `deviceos-regular-admin-${randomUUID()}`, role: 'ADMIN', accountStatus: 'ACTIVE' } })
  const support = await prisma.user.create({ data: { phone: `deviceos-support-${randomUUID()}`, role: 'SUPPORT', accountStatus: 'ACTIVE' } })
  const { accessToken: adminToken } = await issueTokens(admin.id, admin.role, undefined, { mfaVerifiedAt: new Date() })
  const { accessToken: supportToken } = await issueTokens(support.id, support.role, undefined, { mfaVerifiedAt: new Date() })
  const adminHeaders = { authorization: `Bearer ${adminToken}` }
  const displayOne = await prisma.display.create({ data: { deviceId: `deviceos-${randomUUID()}`, name: 'DeviceOS integration one', state: 'READY' } })
  const displayTwo = await prisma.display.create({ data: { deviceId: `deviceos-${randomUUID()}`, name: 'DeviceOS integration two', state: 'READY' } })
  const pairingTwo = 'DEVICEOS-TWO'
  const issuedCode = await app.inject({ method: 'POST', url: `/api/admin/deviceos/displays/${displayOne.id}/enrollment-code`, headers: adminHeaders, payload: {} })
  assert.equal(issuedCode.statusCode, 200, issuedCode.body)
  const pairingOne = issuedCode.json().data.pairingCode as string
  await prisma.displayPairingCode.create({ data: { displayId: displayTwo.id, codeHash: hashSecret(pairingTwo), codeLast4: pairingTwo.slice(-4), purpose: 'DEVICEOS', expiresAt: new Date(Date.now() + 60_000) } })
  const screenPlayerWrongPurpose = await app.inject({ method: 'POST', url: '/api/device/pair', payload: { pairingCode: pairingOne, deviceId: `player-${randomUUID()}` } })
  assert.equal(screenPlayerWrongPurpose.statusCode, 400, screenPlayerWrongPurpose.body)
  const { accessToken: regularAdminToken } = await issueTokens(regularAdmin.id, regularAdmin.role, undefined, { mfaVerifiedAt: new Date() })
  const regularAdminHeaders = { authorization: `Bearer ${regularAdminToken}` }
  const supportHeaders = { authorization: `Bearer ${supportToken}` }
  const enrolledOne = await app.inject({ method: 'POST', url: '/api/deviceos/enroll', payload: { pairingCode: pairingOne, agentVersionName: 'test', agentVersionCode: 1 } })
  const enrolledTwo = await app.inject({ method: 'POST', url: '/api/deviceos/enroll', payload: { pairingCode: pairingTwo, agentVersionName: 'test', agentVersionCode: 1 } })
  assert.equal(enrolledOne.statusCode, 200, enrolledOne.body)
  assert.equal(enrolledTwo.statusCode, 200, enrolledTwo.body)
  const deviceOne = enrolledOne.json().data
  const deviceTwo = enrolledTwo.json().data
  const deviceOneHeaders = { authorization: `Bearer ${deviceOne.deviceToken}` }
  const deviceTwoHeaders = { authorization: `Bearer ${deviceTwo.deviceToken}` }
  let applicationId: string | undefined

  try {
    const replay = await app.inject({ method: 'POST', url: '/api/deviceos/enroll', payload: { pairingCode: pairingOne } })
    assert.equal(replay.statusCode, 400)

    const unauthorizedRegister = await app.inject({ method: 'POST', url: '/api/admin/deviceos/applications', headers: supportHeaders, payload: { packageName: 'com.ooro.integration', displayName: 'Integration app' } })
    assert.equal(unauthorizedRegister.statusCode, 403)
    const registered = await app.inject({ method: 'POST', url: '/api/admin/deviceos/applications', headers: adminHeaders, payload: { packageName: 'com.ooro.integration', displayName: 'Integration app' } })
    assert.equal(registered.statusCode, 200, registered.body)
    const registeredApplicationId = registered.json().data.id as string
    applicationId = registeredApplicationId

    // Exercise the migrated queue with synthetic enrolled devices only.
    const commandPath = `/api/admin/deviceos/devices/${deviceOne.managedDeviceId}/commands`
    const command = { commandType: 'RESTART_APP', packageName: 'com.ooro.integration' }
    const enqueue = (headers: typeof adminHeaders) =>
      app.inject({ method: 'POST', url: commandPath, headers, payload: command })
    assert.equal((await enqueue(supportHeaders)).statusCode, 403)
    const queued = await enqueue(adminHeaders)
    assert.equal(queued.statusCode, 200)
    const commandId = queued.json().data.id
    const pollCommands = async (headers: typeof deviceOneHeaders) => {
      const res = await app.inject({ method: 'GET', url: '/api/deviceos/commands', headers })
      assert.equal(res.statusCode, 200)
      return res.json().data.map((item: { id: string }) => item.id)
    }
    assert.deepEqual(await pollCommands(deviceTwoHeaders), [])
    assert.ok(Date.parse(queued.json().data.expiresAt) - Date.now() > 3 * 15 * 60_000, 'expiry must allow several 15-minute polls')
    // Issuing the same open command again must not run the action twice.
    assert.equal((await enqueue(adminHeaders)).json().data.id, commandId)
    assert.deepEqual(await pollCommands(deviceOneHeaders), [commandId])
    const firstDelivery = await prisma.deviceOsCommand.findUniqueOrThrow({ where: { id: commandId } })
    assert.equal(firstDelivery.status, 'DELIVERED')
    assert.equal(firstDelivery.acknowledgedAt, null)
    // The response may have been lost, so it is offered again until the device answers.
    assert.deepEqual(await pollCommands(deviceOneHeaders), [commandId])
    assert.deepEqual((await prisma.deviceOsCommand.findUniqueOrThrow({ where: { id: commandId } })).deliveredAt, firstDelivery.deliveredAt)
    const acknowledge = (headers: typeof deviceOneHeaders, status = 'SUCCEEDED', id: string = commandId) => app.inject({
      method: 'POST', url: `/api/deviceos/commands/${id}/ack`, headers, payload: { status },
    })
    const row = (id: string) => prisma.deviceOsCommand.findUniqueOrThrow({ where: { id } })
    assert.equal((await acknowledge(deviceTwoHeaders)).statusCode, 404)
    assert.equal((await acknowledge(deviceOneHeaders, 'PROCESSING')).statusCode, 200)
    assert.equal((await acknowledge(deviceOneHeaders, 'RECEIVED')).json().data.status, 'PROCESSING')
    assert.deepEqual(await pollCommands(deviceOneHeaders), [commandId])
    assert.equal((await row(commandId)).status, 'PROCESSING')
    assert.equal((await acknowledge(deviceOneHeaders)).statusCode, 200)
    const succeeded = await row(commandId)
    assert.equal(succeeded.status, 'SUCCEEDED')
    assert.deepEqual(await pollCommands(deviceOneHeaders), [])
    // A repeated or stale acknowledgement is accepted and changes nothing: an error would block the agent's queue.
    for (const status of ['SUCCEEDED', 'FAILED', 'RECEIVED']) {
      const late = await acknowledge(deviceOneHeaders, status)
      assert.equal(late.statusCode, 200, late.body)
      assert.equal(late.json().data.status, 'SUCCEEDED')
    }
    assert.deepEqual((await row(commandId)).acknowledgedAt, succeeded.acknowledgedAt)

    const past = new Date(Date.now() - 1_000)
    const never = (await enqueue(adminHeaders)).json().data.id as string
    assert.notEqual(never, commandId)
    await prisma.deviceOsCommand.update({ where: { id: never }, data: { expiresAt: past } })
    // An administrator sees the expiry even when the device never polls.
    const listed = await app.inject({ method: 'GET', url: commandPath, headers: adminHeaders })
    assert.equal(listed.json().data.find((item: { id: string }) => item.id === never).status, 'FAILED')
    assert.equal((await row(never)).errorCode, 'EXPIRED')
    assert.deepEqual(await pollCommands(deviceOneHeaders), [])

    const silent = (await enqueue(adminHeaders)).json().data.id as string
    assert.deepEqual(await pollCommands(deviceOneHeaders), [silent])
    await prisma.deviceOsCommand.update({ where: { id: silent }, data: { expiresAt: past } })
    assert.deepEqual(await pollCommands(deviceOneHeaders), [])
    assert.equal((await row(silent)).status, 'FAILED')
    assert.equal((await row(silent)).errorCode, 'EXPIRED_UNACKNOWLEDGED')
    // Asking to start it does not bring it back, whether or not the timeout has been recorded yet.
    assert.equal((await acknowledge(deviceOneHeaders, 'PROCESSING', silent)).json().data.status, 'FAILED')
    const unmarked = (await enqueue(adminHeaders)).json().data.id as string
    await prisma.deviceOsCommand.update({ where: { id: unmarked }, data: { expiresAt: past } })
    assert.equal((await acknowledge(deviceOneHeaders, 'PROCESSING', unmarked)).json().error.code, 'COMMAND_EXPIRED')
    // The device's own result, arriving late, is the truth.
    assert.equal((await acknowledge(deviceOneHeaders, 'SUCCEEDED', silent)).statusCode, 200)
    const recovered = await row(silent)
    assert.deepEqual([recovered.status, recovered.errorCode, recovered.failedAt], ['SUCCEEDED', null, null])

    const release = await prisma.applicationRelease.create({ data: { applicationId: registeredApplicationId, packageName: 'com.ooro.integration', versionCode: 1, versionName: '1.0.0', minSdk: 26, targetSdk: 35, sha256: 'ab'.repeat(32), certificateSha256: 'cd'.repeat(32), storageKey: `deviceos-test-${randomUUID()}.apk`, sizeBytes: 4, approvalStatus: 'APPROVED' } })
    const campaign = await prisma.deploymentCampaign.create({ data: { name: 'DeviceOS integration campaign', applicationId: registeredApplicationId, releaseId: release.id, state: 'ACTIVE', targetingMode: 'DEVICES', cohortSeed: randomUUID(), createdBy: admin.id } })
    await prisma.deploymentTarget.create({ data: { campaignId: campaign.id, managedDeviceId: deviceTwo.managedDeviceId, state: 'ASSIGNED', assignedAt: new Date(), attempts: { create: { managedDeviceId: deviceTwo.managedDeviceId, attemptNumber: 1, state: 'ASSIGNED', idempotencyKey: `${campaign.id}:attempt-1` } } } })
    const deploymentPayload = { acknowledgeManualRecovery: true, name: 'DeviceOS integration versioned campaign', applicationId: registeredApplicationId, releaseId: release.id, targetingMode: 'DEVICES', deviceIds: [deviceTwo.managedDeviceId] }
    const deploymentKey = randomUUID()
    const deploymentUrl = '/api/admin/deviceos/deployments'
    const missingApplication = await app.inject({ method: 'POST', url: deploymentUrl, headers: adminHeaders, payload: { ...deploymentPayload, applicationId: undefined } })
    assert.equal(missingApplication.statusCode, 422)
    assert.match(missingApplication.json().error.message, /Application ID is required/)
    const missingRelease = await app.inject({ method: 'POST', url: deploymentUrl, headers: adminHeaders, payload: { ...deploymentPayload, releaseId: undefined } })
    assert.equal(missingRelease.statusCode, 422)
    assert.match(missingRelease.json().error.message, /Release ID is required/)
    const malformedApplication = await app.inject({ method: 'POST', url: deploymentUrl, headers: adminHeaders, payload: { ...deploymentPayload, applicationId: 'screen-label' } })
    assert.equal(malformedApplication.statusCode, 422)
    assert.match(malformedApplication.json().error.message, /Application ID must be a valid UUID/)
    const emptyDevices = await app.inject({ method: 'POST', url: deploymentUrl, headers: adminHeaders, payload: { ...deploymentPayload, deviceIds: [] } })
    assert.equal(emptyDevices.statusCode, 422)
    assert.equal(emptyDevices.json().error.code, 'TARGET_DEVICES_REQUIRED')
    const missingGroup = await app.inject({ method: 'POST', url: deploymentUrl, headers: adminHeaders, payload: { ...deploymentPayload, targetingMode: 'GROUP', groupId: undefined, deviceIds: undefined } })
    assert.equal(missingGroup.statusCode, 422)
    assert.equal(missingGroup.json().error.code, 'TARGET_GROUP_REQUIRED')
    const missingCity = await app.inject({ method: 'POST', url: deploymentUrl, headers: adminHeaders, payload: { ...deploymentPayload, targetingMode: 'CITY', city: '  ', deviceIds: undefined } })
    assert.equal(missingCity.statusCode, 422)
    assert.equal(missingCity.json().error.code, 'TARGET_CITY_REQUIRED')
    const invalidPercentage = await app.inject({ method: 'POST', url: deploymentUrl, headers: adminHeaders, payload: { ...deploymentPayload, targetingMode: 'PERCENTAGE', targetPercentage: 0, deviceIds: undefined } })
    assert.equal(invalidPercentage.statusCode, 422)
    const mismatchedRelease = await app.inject({ method: 'POST', url: deploymentUrl, headers: adminHeaders, payload: { ...deploymentPayload, applicationId: randomUUID() } })
    assert.equal(mismatchedRelease.statusCode, 422)
    assert.equal(mismatchedRelease.json().error.code, 'RELEASE_APPLICATION_MISMATCH')
    const adminCannotCreateDeployment = await app.inject({ method: 'POST', url: deploymentUrl, headers: regularAdminHeaders, payload: deploymentPayload })
    assert.equal(adminCannotCreateDeployment.statusCode, 403)
    const rejectedUnverified = await app.inject({ method: 'POST', url: deploymentUrl, headers: adminHeaders, payload: deploymentPayload })
    assert.equal(rejectedUnverified.statusCode, 409)
    assert.equal(rejectedUnverified.json().error.code, 'INSTALLER_CAPABILITY_UNVERIFIED')
    await prisma.managedDevice.update({ where: { id: deviceTwo.managedDeviceId }, data: { manufacturer: 'Integration vendor', model: 'Integration board', capabilities: { deviceOwner: true, androidSdkInt: 35, buildFingerprint: 'integration-fixture-only', installerCapabilities: { silentPackageInstallEligible: true } }, lastSeenAt: new Date() } })
    const verifiedInstaller = await app.inject({ method: 'POST', url: `/api/admin/deviceos/devices/${deviceTwo.managedDeviceId}/installer-capability-verification`, headers: adminHeaders, payload: { verified: true, evidence: 'Disposable test fixture representing a verified same-signer staging installation.' } })
    assert.equal(verifiedInstaller.statusCode, 200, verifiedInstaller.body)
    const createdDeployment = await app.inject({ method: 'POST', url: '/api/admin/deviceos/deployments', headers: { ...adminHeaders, 'idempotency-key': deploymentKey }, payload: deploymentPayload })
    assert.equal(createdDeployment.statusCode, 200, createdDeployment.body)
    const repeatedDeployment = await app.inject({ method: 'POST', url: '/api/admin/deviceos/deployments', headers: { ...adminHeaders, 'idempotency-key': deploymentKey }, payload: deploymentPayload })
    assert.equal(repeatedDeployment.statusCode, 200, repeatedDeployment.body)
    assert.equal(repeatedDeployment.json().data.campaign.id, createdDeployment.json().data.campaign.id)
    const conflictingDeployment = await app.inject({ method: 'POST', url: '/api/admin/deviceos/deployments', headers: { ...adminHeaders, 'idempotency-key': deploymentKey }, payload: { ...deploymentPayload, deviceIds: [deviceOne.managedDeviceId] } })
    assert.equal(conflictingDeployment.statusCode, 409, conflictingDeployment.body)
    const versionedCampaignId = createdDeployment.json().data.campaign.id as string
    const versionedState = await app.inject({ method: 'GET', url: '/api/deviceos/state', headers: deviceTwoHeaders })
    assert.equal(versionedState.statusCode, 200, versionedState.body)
    assert.equal(versionedState.json().data.desiredStateVersion, 1)
    const paused = await app.inject({ method: 'POST', url: `/api/admin/deviceos/deployments/${versionedCampaignId}/pause`, headers: adminHeaders, payload: { reason: 'Integration pause' } })
    assert.equal(paused.statusCode, 200, paused.body)
    const repeatedPause = await app.inject({ method: 'POST', url: `/api/admin/deviceos/deployments/${versionedCampaignId}/pause`, headers: adminHeaders, payload: { reason: 'Repeated integration pause' } })
    assert.equal(repeatedPause.statusCode, 200, repeatedPause.body)
    const pausedState = await app.inject({ method: 'GET', url: '/api/deviceos/state', headers: deviceTwoHeaders })
    assert.equal(pausedState.json().data.desiredStateVersion, 2)
    const resumed = await app.inject({ method: 'POST', url: `/api/admin/deviceos/deployments/${versionedCampaignId}/resume`, headers: adminHeaders, payload: {} })
    assert.equal(resumed.statusCode, 200, resumed.body)
    const resumedState = await app.inject({ method: 'GET', url: '/api/deviceos/state', headers: deviceTwoHeaders })
    assert.equal(resumedState.json().data.desiredStateVersion, 3)

    const ownState = await app.inject({ method: 'GET', url: '/api/deviceos/state', headers: deviceOneHeaders })
    const assignedState = await app.inject({ method: 'GET', url: '/api/deviceos/state', headers: deviceTwoHeaders })
    assert.equal(ownState.statusCode, 200, ownState.body)
    assert.equal(assignedState.statusCode, 200, assignedState.body)
    assert.equal(ownState.json().data.targets.length, 0)
    assert.equal(assignedState.json().data.targets.length, 2)
    assert.equal('storageKey' in assignedState.json().data.targets[0].campaign.release, false)
    assert.equal('approvedBy' in assignedState.json().data.targets[0].campaign.release, false)

    const unauthorizedAllowlistChange = await app.inject({ method: 'POST', url: `/api/admin/deviceos/applications/${registeredApplicationId}/allowlist`, headers: supportHeaders, payload: { allowed: false } })
    assert.equal(unauthorizedAllowlistChange.statusCode, 403)
    const blocked = await app.inject({ method: 'POST', url: `/api/admin/deviceos/applications/${registeredApplicationId}/allowlist`, headers: adminHeaders, payload: { allowed: false } })
    assert.equal(blocked.statusCode, 200, blocked.body)
    const blockedState = await app.inject({ method: 'GET', url: '/api/deviceos/state', headers: deviceTwoHeaders })
    assert.equal(blockedState.statusCode, 200, blockedState.body)
    assert.equal(blockedState.json().data.targets.length, 0)
    const blockedDownload = await app.inject({ method: 'GET', url: `/api/deviceos/releases/${release.id}/download-url`, headers: deviceTwoHeaders })
    assert.equal(blockedDownload.statusCode, 403, blockedDownload.body)
    const reallowed = await app.inject({ method: 'POST', url: `/api/admin/deviceos/applications/${registeredApplicationId}/allowlist`, headers: adminHeaders, payload: { allowed: true } })
    assert.equal(reallowed.statusCode, 200, reallowed.body)
    const reallowedState = await app.inject({ method: 'GET', url: '/api/deviceos/state', headers: deviceTwoHeaders })
    assert.equal(reallowedState.json().data.targets.length, 2)

    const eventTargetId = assignedState.json().data.targets[0].id as string
    const reportEvent = async (state: string, fields: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: `/api/deviceos/targets/${eventTargetId}/events`, headers: deviceTwoHeaders, payload: { state, idempotencyKey: `integration-event-${state.toLowerCase()}-${randomUUID()}`, ...fields } })
    assert.equal((await reportEvent('DOWNLOADING')).statusCode, 200)
    const downloaded = await reportEvent('DOWNLOADED', { bytesDownloaded: 4 })
    assert.equal(downloaded.statusCode, 200, downloaded.body)
    assert.equal((await reportEvent('VERIFIED', { checksumVerified: true })).statusCode, 200)
    assert.equal((await reportEvent('INSTALLING', { installerSessionId: 'integration-session', installerStatus: 'PENDING' })).statusCode, 200)
    assert.equal((await reportEvent('PENDING_USER_ACTION', { installerStatus: 'PENDING_USER_ACTION', installerMessage: 'Confirmation required' })).statusCode, 200)
    assert.equal((await reportEvent('INSTALLING', { installerSessionId: 'integration-session', installerStatus: 'RESUMED' })).statusCode, 200)
    assert.equal((await reportEvent('INSTALLED', { installerStatus: 'SUCCESS', installedVersionCode: 1, installedVersionName: '1.0.0' })).statusCode, 200)
    assert.equal((await reportEvent('HEALTH_CHECK')).statusCode, 200)
    const healthyEvent = await reportEvent('HEALTHY', { healthStatus: 'HEALTHY', installedVersionCode: 1, installedVersionName: '1.0.0', installedCertificateSha256: 'cd'.repeat(32) })
    assert.equal(healthyEvent.statusCode, 200, healthyEvent.body)
    const duplicateEventKey = `integration-duplicate-${randomUUID()}`
    const duplicatePayload = { state: 'DOWNLOADING', idempotencyKey: duplicateEventKey }
    const duplicateFirst = await app.inject({ method: 'POST', url: `/api/deviceos/targets/${assignedState.json().data.targets[1].id}/events`, headers: deviceTwoHeaders, payload: duplicatePayload })
    const duplicateSecond = await app.inject({ method: 'POST', url: `/api/deviceos/targets/${assignedState.json().data.targets[1].id}/events`, headers: deviceTwoHeaders, payload: duplicatePayload })
    assert.equal(duplicateFirst.statusCode, 200, duplicateFirst.body)
    assert.equal(duplicateSecond.statusCode, 200, duplicateSecond.body)

    await prisma.deviceCredential.updateMany({ where: { managedDeviceId: deviceOne.managedDeviceId, revokedAt: null }, data: { expiresAt: new Date(Date.now() - 1_000) } })
    const expiredState = await app.inject({ method: 'GET', url: '/api/deviceos/state', headers: deviceOneHeaders })
    assert.equal(expiredState.statusCode, 401)

    const heartbeatRequestId = randomUUID()
    const heartbeatPayload = { requestId: heartbeatRequestId, inventory: [{ packageName: 'com.ooro.integration', versionCode: 1, certificateSha256: 'cd'.repeat(32) }], telemetry: { observationMode: true } }
    const heartbeat = await app.inject({ method: 'POST', url: '/api/deviceos/heartbeat', headers: deviceTwoHeaders, payload: heartbeatPayload })
    assert.equal(heartbeat.statusCode, 200, heartbeat.body)
    assert.equal(heartbeat.json().data.replayed, false)
    const heartbeatReplay = await app.inject({ method: 'POST', url: '/api/deviceos/heartbeat', headers: deviceTwoHeaders, payload: heartbeatPayload })
    assert.equal(heartbeatReplay.statusCode, 200, heartbeatReplay.body)
    assert.equal(heartbeatReplay.json().data.replayed, true)
    const rotationRequestId = randomUUID()
    const rotated = await app.inject({ method: 'POST', url: '/api/deviceos/rotate-credential', headers: deviceTwoHeaders, payload: { requestId: rotationRequestId } })
    assert.equal(rotated.statusCode, 200, rotated.body)
    const rotatedHeaders = { authorization: `Bearer ${rotated.json().data.deviceToken}` }
    const rotationReplay = await app.inject({ method: 'POST', url: '/api/deviceos/rotate-credential', headers: rotatedHeaders, payload: { requestId: rotationRequestId } })
    assert.equal(rotationReplay.statusCode, 409, rotationReplay.body)
    const revoke = await app.inject({ method: 'POST', url: `/api/admin/deviceos/devices/${deviceTwo.managedDeviceId}/revoke`, headers: adminHeaders, payload: {} })
    assert.equal(revoke.statusCode, 200, revoke.body)
    const revokedState = await app.inject({ method: 'GET', url: '/api/deviceos/state', headers: deviceTwoHeaders })
    assert.equal(revokedState.statusCode, 401)
  } finally {
    await prisma.deploymentCampaign.deleteMany({ where: { id: { in: await prisma.deploymentCampaign.findMany({ where: { name: { startsWith: 'DeviceOS integration' } }, select: { id: true } }).then(rows => rows.map(row => row.id)) } } })
    if (applicationId) await prisma.applicationRelease.deleteMany({ where: { applicationId } })
    await prisma.managedDevice.deleteMany({ where: { id: { in: [deviceOne.managedDeviceId, deviceTwo.managedDeviceId] } } })
    await prisma.display.deleteMany({ where: { id: { in: [displayOne.id, displayTwo.id] } } })
    await prisma.managedApplication.deleteMany({ where: { packageName: 'com.ooro.integration' } })
    await prisma.user.deleteMany({ where: { id: { in: [admin.id, regularAdmin.id, support.id] } } })
  }
})

test('Screen Player commands whose response was lost are offered again until acknowledged', { skip: !enabled }, async () => {
  const token = randomUUID()
  const display = await prisma.display.create({ data: { deviceId: `lost-${randomUUID()}`, name: 'Lost response', state: 'READY', deviceTokenHash: hashSecret(token), pairingStatus: 'PAIRED' } })
  const headers = { authorization: `Bearer ${token}` }
  const poll = async () => {
    const res = await app.inject({ method: 'GET', url: '/api/device/commands', headers })
    assert.equal(res.statusCode, 200, res.body)
    return res.json().data.map((item: { id: string }) => item.id)
  }
  try {
    assert.deepEqual(await poll(), [])
    const { id } = await prisma.displayCommand.create({ data: { displayId: display.id, commandType: 'SYNC_MANIFEST' } })
    assert.deepEqual(await poll(), [id])
    assert.deepEqual(await poll(), [])
    // Longer than one 90-second player cycle must never pass before it is offered again.
    await prisma.displayCommand.update({ where: { id }, data: { deliveredAt: new Date(Date.now() - 90_000) } })
    assert.deepEqual(await poll(), [id])
    const ack = await app.inject({ method: 'POST', url: `/api/device/commands/${id}/ack`, headers, payload: { status: 'SUCCEEDED' } })
    assert.equal(ack.statusCode, 200, ack.body)
    await prisma.displayCommand.update({ where: { id }, data: { deliveredAt: new Date(Date.now() - 90_000) } })
    assert.deepEqual(await poll(), [])
  } finally {
    await prisma.display.delete({ where: { id: display.id } })
  }
})
