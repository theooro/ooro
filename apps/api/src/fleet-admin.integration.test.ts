import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma as db } from './prisma.js'
import { issueTokens } from './http.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /\/ooro_(test|fleet)$/.test(new URL(process.env.DATABASE_URL!).pathname)
after(async () => { await app.close(); await db.$disconnect() })

async function makeAdmin() {
  const user = await db.user.create({ data: { role: 'ADMIN', accountStatus: 'ACTIVE' } })
  return (await issueTokens(user.id, 'ADMIN', undefined, { mfaVerifiedAt: new Date() })).accessToken
}
async function call(token: string, url: string, payload?: object, status = 200) {
  const res = await app.inject({ url, method: payload ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + token }, payload })
  assert.equal(res.statusCode, status, url + ' ' + res.body)
  return res.json()
}
const makeScreen = (data: { state?: string; pairingStatus?: string; lastHeartbeatAt?: Date } = {}) =>
  db.display.create({ data: { deviceId: randomUUID(), name: 'Same name', state: 'READY', ...data } })

test('screen groups and network lists leave out removed screens and never invent health', { skip: !enabled }, async () => {
  const token = await makeAdmin()
  const silent = await makeScreen()
  const live = await makeScreen({ lastHeartbeatAt: new Date() })
  const disabled = await makeScreen({ state: 'DISABLED' })
  const deleted = await makeScreen({ state: 'DELETED' })
  const removing = await makeScreen({ state: 'DISABLED', pairingStatus: 'REMOVAL_PENDING' })
  const group = await db.screenGroup.create({ data: { name: randomUUID(), members: { create: [{ displayId: live.id }, { displayId: deleted.id }] } } })

  const data = (await call(token, '/api/admin/scheduler')).data
  const byId = new Map<string, { connectivity: string }>(data.screens.map((screen: { id: string; connectivity: string }) => [screen.id, screen]))
  assert.equal(byId.get(silent.id)?.connectivity, 'NEVER_CONNECTED')
  assert.equal(byId.get(live.id)?.connectivity, 'ONLINE')
  assert.ok(byId.has(disabled.id))
  assert.ok(!byId.has(deleted.id) && !byId.has(removing.id))
  assert.deepEqual(data.groups.find((item: { id: string }) => item.id === group.id).members.map((member: { displayId: string }) => member.displayId), [live.id])

  const network = (await call(token, '/api/admin/network')).data
  assert.ok(!network.screens.some((screen: { id: string }) => screen.id === deleted.id || screen.id === removing.id))
  // Neither list may bring a removed screen back.
  await call(token, '/api/admin/network', { kind: 'screen', id: deleted.id, vehicleId: null, state: 'READY', tags: [] }, 404)
  assert.equal((await db.display.findUniqueOrThrow({ where: { id: deleted.id } })).state, 'DELETED')
  await call(token, '/api/admin/screen-groups', { name: randomUUID(), screenIds: [deleted.id] }, 422)
})

test('network lists the registered driver, relief grants and the current shift holder', { skip: !enabled }, async () => {
  const token = await makeAdmin()
  const driver = await db.driver.create({ data: { onboardingStatus: 'APPROVED', user: { create: { name: 'Relief driver', accountStatus: 'ACTIVE' } } } })
  const vehicle = await db.vehicle.create({ data: { driverId: driver.id, type: 'AUTO', registrationNumber: randomUUID(), manufacturer: 'A', model: 'B', status: 'ACTIVE' } })
  const screen = await makeScreen()
  const access = await db.driverAccess.create({ data: { driverId: driver.id, vehicleId: vehicle.id, displayId: screen.id } })
  await db.driverShift.create({ data: { accessId: access.id, driverId: driver.id, vehicleId: vehicle.id, displayId: screen.id } })

  const data = (await call(token, '/api/admin/network')).data
  assert.ok(data.accesses.some((row: { driverId: string; vehicleId: string }) => row.driverId === driver.id && row.vehicleId === vehicle.id))
  assert.ok(data.shifts.some((row: { driverId: string; vehicleId: string }) => row.driverId === driver.id && row.vehicleId === vehicle.id))
  assert.equal(data.drivers.find((row: { id: string }) => row.id === driver.id).user.name, 'Relief driver')
})

test('deleting a group keeps its screens and is refused while a software rollout still targets it', { skip: !enabled }, async () => {
  const token = await makeAdmin()
  const screen = await makeScreen()
  const group = await db.screenGroup.create({ data: { name: randomUUID(), members: { create: [{ displayId: screen.id }] } } })
  const application = await db.managedApplication.create({ data: { packageName: 'test.' + randomUUID(), displayName: 'Test' } })
  const release = await db.applicationRelease.create({ data: { applicationId: application.id, packageName: application.packageName, versionCode: 1, versionName: '1', minSdk: 26, targetSdk: 35, sha256: 'a'.repeat(64), certificateSha256: 'b'.repeat(64), storageKey: randomUUID(), sizeBytes: 1 } })
  const device = await db.managedDevice.create({ data: { displayId: screen.id } })
  const rollout = await db.deploymentCampaign.create({ data: { name: 'Rollout', applicationId: application.id, releaseId: release.id, state: 'ACTIVE', targetingMode: 'GROUP', targetingSpec: { groupId: group.id }, cohortSeed: 'seed', targets: { create: { managedDeviceId: device.id, state: 'ASSIGNED' } } } })

  const refused = await call(token, '/api/admin/screen-groups', { id: group.id, delete: true }, 409)
  assert.equal(refused.error.code, 'GROUP_IN_USE')

  await db.deploymentTarget.updateMany({ where: { campaignId: rollout.id }, data: { state: 'HEALTHY' } })
  await call(token, '/api/admin/screen-groups', { id: group.id, delete: true })
  assert.equal(await db.screenGroup.count({ where: { id: group.id } }), 0)
  assert.equal(await db.display.count({ where: { id: screen.id } }), 1)
  assert.equal(await db.auditLog.count({ where: { action: 'SCREEN_GROUP_DELETED', entityId: group.id } }), 1)
})

test('a vehicle can be created, edited, linked to a screen and assigned to a driver, and unlinking revokes access', { skip: !enabled }, async () => {
  const token = await makeAdmin()
  const makeDriver = async () => db.driver.create({ data: { onboardingStatus: 'APPROVED', user: { create: { role: 'DRIVER', accountStatus: 'ACTIVE', phone: randomUUID(), name: 'Driver' } } } })
  const [driver, replacement] = [await makeDriver(), await makeDriver()]
  const screen = await db.display.create({ data: { deviceId: randomUUID(), name: 'Linked', state: 'READY', deviceTokenHash: randomUUID() } })
  const registration = 'KA-' + randomUUID().slice(0, 8)
  const vehicle = { kind: 'vehicle', registrationNumber: registration, driverId: driver.id, type: 'AUTO', city: 'Bengaluru' }
  const { id } = (await call(token, '/api/admin/network', vehicle)).data
  await call(token, '/api/admin/network', { ...vehicle, id, area: 'Indiranagar' })
  assert.equal((await db.vehicle.findUniqueOrThrow({ where: { id } })).area, 'Indiranagar')

  const grant = { driverId: driver.id, vehicleId: id, displayId: screen.id, grant: true }
  await call(token, '/api/admin/v1/access', grant, 403) // not linked yet
  await call(token, '/api/admin/network', { kind: 'screen', id: screen.id, vehicleId: id, tags: [] })
  await call(token, '/api/admin/v1/access', grant)
  const live = () => db.driverAccess.count({ where: { vehicleId: id, revokedAt: null } })
  assert.equal(await live(), 1)

  // Handing the vehicle to another driver withdraws the previous driver's access.
  await call(token, '/api/admin/network', { ...vehicle, id, driverId: replacement.id })
  assert.equal(await live(), 0)
  await call(token, '/api/admin/v1/access', { ...grant, driverId: replacement.id })
  await call(token, '/api/admin/network', { kind: 'screen', id: screen.id, vehicleId: null, tags: [] })
  assert.equal(await live(), 0)
})
