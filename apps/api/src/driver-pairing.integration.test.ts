import { consentHash } from './domain/driver-consent.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma as db } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && new URL(process.env.DATABASE_URL!).pathname === '/ooro_test'

async function call(token: string | null, url: string, payload?: object, status = 200) {
  const res = await app.inject({ url, method: payload ? 'POST' : 'GET', headers: token ? { authorization: 'Bearer ' + token } : {}, payload })
  assert.equal(res.statusCode, status, url + ' ' + res.body)
  return res.json().data
}
async function makeAdmin() {
  const user = await db.user.create({ data: { role: 'ADMIN', accountStatus: 'ACTIVE' } })
  return (await issueTokens(user.id, 'ADMIN', undefined, { mfaVerifiedAt: new Date() })).accessToken
}
async function makeDriver() {
  const driver = await db.driver.create({ data: { onboardingStatus: 'APPROVED', user: { create: { accountStatus: 'ACTIVE' } } } })
  const vehicle = await db.vehicle.create({ data: { driverId: driver.id, type: 'AUTO', registrationNumber: randomUUID(), manufacturer: 'A', model: 'B', status: 'ACTIVE' } })
  await db.driverConsentEvent.createMany({ data: (['LOCATION', 'DATA_PROCESSING'] as const).map(purpose => ({ driverId: driver.id, purpose, version: 1, locale: 'en', contentHash: consentHash(purpose, 'en'), action: 'GRANTED', source: 'TEST' })) })
  return { driverId: driver.id, vehicle, token: (await issueTokens(driver.userId, 'DRIVER', driver.id)).accessToken }
}
/** A screen whose player is already paired and running, not yet on any vehicle. */
async function makeScreen() {
  const device = randomUUID()
  const display = await db.display.create({ data: { deviceId: randomUUID(), name: 'pairing test', state: 'READY', deviceTokenHash: hashSecret(device), tags: ['dim-floor-40'], lastHeartbeatAt: new Date() } })
  return { id: display.id, device }
}

test('driver pairs a running screen, takes a shift, dims it and hands the vehicle over', { skip: !enabled }, async () => {
  const ops = await makeAdmin()
  const owner = await makeDriver(), rental = await makeDriver(), stranger = await makeDriver()
  const screen = await makeScreen()
  await db.display.update({ where: { id: screen.id }, data: { vehicleId: owner.vehicle.id } })
  const issue = () => call(ops, `/api/admin/displays/${screen.id}/driver-pairing-code`, {})

  const superseded = await issue()
  const { pairingCode, expiresAt } = await issue()
  assert.ok(Date.parse(expiresAt) - Date.now() <= 10 * 60_000)
  const redeem = (who: { token: string; vehicle: { id: string } }, code: string, status = 200) =>
    call(who.token, '/api/displays/pair', { pairingCode: code, vehicleId: who.vehicle.id }, status)
  await redeem(owner, superseded.pairingCode, 400)
  // A driver code must never enrol a device as the screen itself.
  await call(null, '/api/device/pair', { pairingCode, deviceId: randomUUID() }, 400)

  const paired = await redeem(owner, pairingCode.toLowerCase())
  assert.equal(paired.displayId, screen.id)
  assert.equal(paired.state, 'READY', 'pairing a running screen must not take it out of service')
  await redeem(owner, pairingCode, 400)

  const [access] = await call(owner.token, '/api/v1/driver/access')
  assert.equal(access.displayId, screen.id)
  const shift = await call(owner.token, '/api/v1/driver/switch', { accessId: access.id, expectedShiftId: null })
  const command = await call(owner.token, '/api/v1/driver/dim', { shiftId: shift.id })
  await call(screen.device, '/api/device/commands')
  await call(screen.device, `/api/device/commands/${command.id}/ack`, { status: 'SUCCEEDED' })
  assert.equal(await db.auditLog.count({ where: { action: 'BRIGHTNESS_ACKNOWLEDGED', entityId: screen.id } }), 1)

  // A second screen code cannot move a screen that belongs to another vehicle.
  await redeem(stranger, (await issue()).pairingCode, 403)

  // Rental handover: an administrator grants the second driver, who takes the vehicle over.
  await call(ops, '/api/admin/v1/access', { driverId: rental.driverId, vehicleId: owner.vehicle.id, displayId: screen.id, grant: true })
  const [rentalAccess] = await call(rental.token, '/api/v1/driver/access')
  assert.equal(rentalAccess.activeShiftId, shift.id)
  const rentalShift = await call(rental.token, '/api/v1/driver/switch', { accessId: rentalAccess.id, expectedShiftId: shift.id })
  await call(owner.token, '/api/v1/driver/dim', { shiftId: shift.id }, 409)
  await call(rental.token, '/api/v1/driver/switch', { accessId: rentalAccess.id, expectedShiftId: rentalShift.id, offDuty: true })
  await call(rental.token, '/api/v1/driver/dim', { shiftId: rentalShift.id }, 409)

  const { vehicleId, grants } = await call(ops, '/api/admin/v1/access?displayId=' + screen.id)
  assert.equal(vehicleId, owner.vehicle.id)
  assert.deepEqual(grants.map((grant: { driverId: string }) => grant.driverId).sort(), [owner.driverId, rental.driverId].sort())
  await call(owner.token, '/api/admin/v1/access?displayId=' + screen.id, undefined, 403)
  await call(owner.token, `/api/admin/displays/${screen.id}/driver-pairing-code`, {}, 403)
})

test('driver access follows the administrator assignment and is withdrawn with it', { skip: !enabled }, async () => {
  const ops = await makeAdmin()
  const owner = await makeDriver(), stranger = await makeDriver()
  const unassigned = await makeScreen()
  const issue = (id: string, status = 200) => call(ops, `/api/admin/displays/${id}/driver-pairing-code`, {}, status)
  await issue(unassigned.id, 409)

  const assigned = async () => {
    const screen = await makeScreen()
    await db.display.update({ where: { id: screen.id }, data: { vehicleId: owner.vehicle.id } })
    const { pairingCode } = await issue(screen.id)
    await call(stranger.token, '/api/displays/pair', { pairingCode, vehicleId: stranger.vehicle.id }, 403)
    await call(owner.token, '/api/displays/pair', { pairingCode, vehicleId: owner.vehicle.id })
    const access = await db.driverAccess.findFirstOrThrow({ where: { displayId: screen.id, revokedAt: null } })
    const shift = await call(owner.token, '/api/v1/driver/switch', { accessId: access.id, expectedShiftId: null })
    assert.equal(await db.auditLog.count({ where: { action: 'DRIVER_SHIFT_STARTED', entityId: shift.id } }), 1)
    return { id: screen.id, shiftId: shift.id as string }
  }
  const withdrawn = async (screen: { id: string; shiftId: string }, how: string) => {
    assert.equal(await db.driverAccess.count({ where: { displayId: screen.id, revokedAt: null } }), 0, how)
    assert.ok((await db.driverShift.findUniqueOrThrow({ where: { id: screen.shiftId } })).endedAt, how)
    assert.equal(await db.auditLog.count({ where: { action: 'DRIVER_SHIFT_ENDED', entityId: screen.shiftId } }), 1, how)
    await call(owner.token, '/api/v1/driver/dim', { shiftId: screen.shiftId }, 409)
  }
  const admin = async (method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => {
    const res = await app.inject({ method, url, payload, headers: { authorization: 'Bearer ' + ops } })
    assert.equal(res.statusCode, 200, url + ' ' + res.body)
  }

  const unpaired = await assigned()
  await admin('POST', `/api/admin/displays/${unpaired.id}/unpair`)
  await withdrawn(unpaired, 'unpair')
  const removed = await assigned()
  await admin('DELETE', `/api/admin/displays/${removed.id}`)
  await withdrawn(removed, 'delete')
  const moved = await assigned()
  await admin('PATCH', `/api/admin/displays/${moved.id}/assignment`, { vehicleId: null })
  await withdrawn(moved, 'assignment')
  const rewired = await assigned()
  await admin('POST', '/api/admin/network', { kind: 'screen', id: rewired.id, vehicleId: stranger.vehicle.id, tags: ['dim-floor-40'] })
  await withdrawn(rewired, 'network screen move')
  const handedOver = await assigned()
  await admin('POST', '/api/admin/network', { kind: 'vehicle', id: owner.vehicle.id, registrationNumber: owner.vehicle.registrationNumber, driverId: stranger.driverId, type: 'AUTO', city: 'Test' })
  await withdrawn(handedOver, 'vehicle handed to another driver')
})

test('repeated wrong driver codes are blocked', { skip: !enabled }, async () => {
  const driver = await makeDriver()
  const guess = async () => (await app.inject({ method: 'POST', url: '/api/displays/pair', headers: { authorization: 'Bearer ' + driver.token }, payload: { pairingCode: 'WRONG2', vehicleId: driver.vehicle.id } })).statusCode
  const statuses: number[] = []
  for (let attempt = 0; attempt < 12; attempt++) statuses.push(await guess())
  assert.equal(statuses[0], 400)
  assert.equal(statuses.at(-1), 429)
  await app.close()
  await db.$disconnect()
})
