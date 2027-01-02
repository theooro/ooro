import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret } from './http.js'
import { DISPLAY_TOKEN_GRACE_MS } from './domain/display-credential.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

async function screen() {
  const token = randomUUID()
  const display = await prisma.display.create({ data: { deviceId: `credential-${token}`, name: 'Synthetic credential screen', deviceTokenHash: hashSecret(token), state: 'READY', pairingStatus: 'PAIRED' } })
  const headers = (bearer: string) => ({ authorization: `Bearer ${bearer}` })
  const check = async (bearer: string) => { const response = await app.inject({ url: '/api/device/credential', headers: headers(bearer) }); return response.statusCode === 200 ? 'OK' : response.json().error.code as string }
  const renew = async (bearer: string) => { const response = await app.inject({ method: 'POST', url: '/api/device/rotate-credential', headers: headers(bearer) }); return { status: response.statusCode, token: response.json().data?.deviceToken as string, code: response.json().error?.code as string } }
  return { display, token, headers, check, renew, row: () => prisma.display.findUniqueOrThrow({ where: { id: display.id } }) }
}
const unknown = 'UNAUTHORIZED'

test('a renewed credential takes over on first use and the old one ends after a short grace', { skip: !enabled }, async () => {
  const f = await screen()
  const next = (await f.renew(f.token)).token
  assert.equal(await f.check(f.token), 'OK')
  assert.equal((await f.row()).deviceTokenHash, hashSecret(f.token), 'the screen may not have received it yet')
  assert.deepEqual(await Promise.all([f.check(next), f.check(next), f.check(next)]), ['OK', 'OK', 'OK'])
  const row = await f.row()
  assert.equal(row.deviceTokenHash, hashSecret(next))
  assert.equal(row.id, f.display.id); assert.equal(row.deviceId, f.display.deviceId)
  assert.ok(row.deviceTokenExpiresAt! > new Date())
  assert.equal(await prisma.auditLog.count({ where: { entityId: row.id, action: 'SCREEN_CREDENTIAL_RENEWED' } }), 1)
  assert.equal(await f.check(f.token), 'OK', 'a request already under way')
  assert.equal((await f.renew(f.token)).code, 'CREDENTIAL_RENEWAL_REFUSED')
  await prisma.displayTokenRenewal.update({ where: { displayId: row.id }, data: { promotedAt: new Date(Date.now() - DISPLAY_TOKEN_GRACE_MS) } })
  assert.equal(await f.check(f.token), unknown)
  assert.equal(await f.check(next), 'OK')
})

test('a lost renewal response is repaired by asking again', { skip: !enabled }, async () => {
  const f = await screen()
  const lost = (await f.renew(f.token)).token
  const next = (await f.renew(f.token)).token
  assert.equal(await f.check(lost), unknown)
  assert.equal(await f.check(next), 'OK')
  const third = (await f.renew(next)).token
  assert.equal(await f.check(third), 'OK')
  assert.equal(await f.check(next), 'OK', 'grace')
  assert.equal(await f.check(f.token), unknown)
})

test('an expired credential is refused as expired and cannot renew itself', { skip: !enabled }, async () => {
  const f = await screen()
  const next = (await f.renew(f.token)).token
  await f.check(next)
  const waiting = (await f.renew(next)).token
  await prisma.display.update({ where: { id: f.display.id }, data: { deviceTokenExpiresAt: new Date(Date.now() - 1) } })
  assert.equal(await f.check(next), 'DEVICE_AUTH_EXPIRED')
  assert.equal((await f.renew(next)).code, 'DEVICE_AUTH_EXPIRED')
  await prisma.displayTokenRenewal.update({ where: { displayId: f.display.id }, data: { expiresAt: new Date(Date.now() - 1) } })
  assert.equal(await f.check(waiting), 'DEVICE_AUTH_EXPIRED')
})

test('a pairing made while the previous API was back does not inherit the end date of an earlier credential', { skip: !enabled }, async () => {
  const f = await screen()
  const renewed = (await f.renew(f.token)).token
  assert.equal(await f.check(renewed), 'OK')
  // The previous API knows nothing of end dates, so its new pairing leaves the old one on the row.
  const paired = randomUUID()
  await prisma.display.update({ where: { id: f.display.id }, data: { deviceTokenHash: hashSecret(paired), deviceTokenExpiresAt: new Date(Date.now() - 1) } })
  assert.equal(await f.check(paired), 'OK')
  assert.equal(await f.check(renewed), unknown)
  const next = (await f.renew(paired)).token
  assert.equal(await f.check(paired), 'OK', 'the answer may have been lost')
  assert.equal(await f.check(next), 'OK')
  assert.ok((await f.row()).deviceTokenExpiresAt! > new Date())
})

test('unpairing revokes the current, the waiting and the replaced credential', { skip: !enabled }, async () => {
  const f = await screen()
  const next = (await f.renew(f.token)).token
  await f.check(next)
  assert.equal((await app.inject({ method: 'POST', url: '/api/device/unpair', headers: f.headers(next) })).statusCode, 200)
  assert.deepEqual([await f.check(next), await f.check(f.token)], [unknown, unknown])

  const g = await screen()
  const waiting = (await g.renew(g.token)).token
  await app.inject({ method: 'POST', url: '/api/device/unpair', headers: g.headers(g.token) })
  assert.equal(await g.check(waiting), unknown)
  assert.equal((await g.row()).deviceTokenHash, null)
})

test('a screen being removed or blocked cannot renew', { skip: !enabled }, async () => {
  const removing = await screen()
  await prisma.displayCommand.create({ data: { displayId: removing.display.id, commandType: 'UNPAIR' } })
  assert.equal((await removing.renew(removing.token)).code, 'CREDENTIAL_RENEWAL_REFUSED')
  const blocked = await screen()
  await prisma.display.update({ where: { id: blocked.display.id }, data: { state: 'BLOCKED' } })
  assert.equal((await blocked.renew(blocked.token)).code, 'CREDENTIAL_RENEWAL_REFUSED')
  assert.equal((await app.inject({ method: 'POST', url: '/api/device/rotate-credential' })).statusCode, 401)
})
test.after(async () => { await app.close(); await prisma.$disconnect() })

test('a renewal keeps the driver, shift, duty, ride, pairing, campaign and proofs; a new pairing or vehicle still ends the assignment', { skip: !enabled }, async () => {
  for (const change of ['renewal', 'pairing', 'vehicle'] as const) {
    const f = await screen()
    const user = await prisma.user.create({ data: { role: 'DRIVER', accountStatus: 'ACTIVE', driver: { create: {} } }, include: { driver: true } })
    const driverId = user.driver!.id
    const vehicle = await prisma.vehicle.create({ data: { driverId, type: 'AUTO', registrationNumber: randomUUID(), manufacturer: 'Synthetic', model: 'Synthetic' } })
    await prisma.display.update({ where: { id: f.display.id }, data: { vehicleId: vehicle.id } })
    const where = { driverId, vehicleId: vehicle.id, displayId: f.display.id }
    const access = await prisma.driverAccess.create({ data: where })
    const shift = await prisma.driverShift.create({ data: { ...where, accessId: access.id } })
    const ride = await prisma.ride.create({ data: { ...where, shiftId: shift.id, provider: 'OORO_NATIVE', source: 'TEST', state: 'ACTIVE_VERIFIED', startedAt: new Date() } })
    const duty = await prisma.dutySession.create({ data: where })
    const campaign = await prisma.campaign.create({ data: { name: `Synthetic renewal ${randomUUID()}`, status: 'ACTIVE', commercialFundingStatus: 'INTERNAL_TEST', creatives: { create: { name: 'main', type: 'IMAGE', status: 'APPROVED', durationSeconds: 10 } } }, include: { creatives: true } })
    const assigned = await prisma.displayCampaignAssignment.create({ data: { campaignId: campaign.id, displayId: f.display.id } })
    await new Promise(resolve => setTimeout(resolve, 60))
    const play = () => { const at = new Date(); return { eventId: randomUUID(), campaignId: campaign.id, creativeId: campaign.creatives[0]!.id, startedAt: at.toISOString(), endedAt: new Date(at.getTime() + 10_000).toISOString(), expectedDuration: 10, actualDuration: 10, playbackCompleted: true } }
    const upload = async (bearer: string, ...events: ReturnType<typeof play>[]) => { const response = await app.inject({ method: 'POST', url: '/api/device/proof-of-play', headers: f.headers(bearer), payload: { events } }); assert.equal(response.statusCode, 200, response.body) }
    const proofs = () => prisma.proofOfPlay.findMany({ where: { displayId: f.display.id }, orderBy: { playbackStartedAt: 'asc' } })
    const earlier = play(), waiting = play()
    await upload(f.token, earlier)
    const recorded = await proofs(), paired = await f.row()
    assert.equal(recorded[0]!.status, 'VALID')
    const next = (await f.renew(f.token)).token
    if (change === 'renewal') {
      assert.equal(await f.check(next), 'OK')
      // The screen sends what it still holds, and one play again whose answer it never saw.
      await upload(next, earlier, waiting)
      const after = await proofs()
      assert.deepEqual(after.filter(row => row.proofId === earlier.eventId), recorded, 'an existing proof is unchanged and not repeated')
      assert.equal(after.find(row => row.proofId === waiting.eventId)?.status, 'VALID')
      assert.equal(after.length, 2)
      const row = await f.row()
      assert.deepEqual([row.pairingStatus, row.pairedAt, row.vehicleId, row.state], [paired.pairingStatus, paired.pairedAt, paired.vehicleId, paired.state])
      assert.deepEqual(await prisma.dutySession.findUniqueOrThrow({ where: { id: duty.id } }), duty)
      assert.deepEqual(await prisma.displayCampaignAssignment.findUniqueOrThrow({ where: { id: assigned.id } }), assigned)
    }
    else await prisma.display.update({ where: { id: f.display.id }, data: change === 'pairing' ? { deviceTokenHash: hashSecret(randomUUID()) } : { vehicleId: null } })
    const kept = change === 'renewal'
    assert.equal((await prisma.driverAccess.findUniqueOrThrow({ where: { id: access.id } })).revokedAt === null, kept, `${change}: access`)
    assert.equal((await prisma.driverShift.findUniqueOrThrow({ where: { id: shift.id } })).endedAt === null, kept, `${change}: shift`)
    assert.equal((await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } })).state, kept ? 'ACTIVE_VERIFIED' : 'CANCELLED', `${change}: ride`)
  }
})
