import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret, issueTokens } from './http.js'
import { DISPLAY_COMMAND_DELIVERY_LEASE_MS } from './domain/display-command.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

async function fixture(commandType = 'RESTART_PLAYER', expiresAt: Date | null = new Date(Date.now() + 600_000)) {
  const token = randomUUID()
  const headers = { authorization: `Bearer ${token}` }
  const display = await prisma.display.create({ data: { deviceId: `command-${token}`, name: 'Synthetic command screen', deviceTokenHash: hashSecret(token), state: 'READY', pairingStatus: 'PAIRED' } })
  const command = await prisma.displayCommand.create({ data: { displayId: display.id, commandType, expiresAt } })
  const poll = async (): Promise<string[]> => (await app.inject({ url: '/api/device/commands', headers })).json().data.map((row: { id: string }) => row.id)
  const ack = (status: string, more: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: `/api/device/commands/${command.id}/ack`, headers, payload: { status, ...more } })
  const row = () => prisma.displayCommand.findUniqueOrThrow({ where: { id: command.id } })
  return { headers, display, command, poll, ack, row }
}

test('a command shows pending, received, executing and completed as separate states', { skip: !enabled }, async () => {
  const f = await fixture()
  assert.equal((await f.row()).status, 'QUEUED')
  await f.poll()
  assert.equal((await f.row()).status, 'DELIVERED')
  for (const status of ['RECEIVED', 'PROCESSING']) {
    assert.equal((await f.ack(status)).statusCode, 200)
    const row = await f.row()
    assert.equal(row.status, status)
    // The proof cutoff reads this time as "the screen had heard", so progress must not set it.
    assert.equal(row.acknowledgedAt, null)
  }
  assert.equal((await f.ack('RECEIVED')).json().data.status, 'PROCESSING', 'a late report changes nothing')
  assert.equal((await f.ack('SUCCEEDED')).statusCode, 200)
  assert.equal((await f.row()).status, 'ACKNOWLEDGED')
  assert.ok((await f.row()).acknowledgedAt)
  assert.equal((await f.ack('PROCESSING')).json().data.status, 'ACKNOWLEDGED')
  assert.equal((await f.ack('FAILED')).statusCode, 409, 'the first outcome stands')
})

test('a started command whose result never came is offered again without losing its state', { skip: !enabled }, async () => {
  const f = await fixture('SYNC_MANIFEST', null)
  await f.poll(); await f.ack('PROCESSING')
  assert.deepEqual(await f.poll(), [])
  await prisma.displayCommand.update({ where: { id: f.command.id }, data: { deliveredAt: new Date(Date.now() - DISPLAY_COMMAND_DELIVERY_LEASE_MS - 1000) } })
  const polls = await Promise.all([f.poll(), f.poll()])
  assert.deepEqual(polls.flat(), [f.command.id], 'one poll gets it, not both')
  assert.equal((await f.row()).status, 'PROCESSING')
})

test('a started command expires, and the screen is told so', { skip: !enabled }, async () => {
  const f = await fixture()
  await f.poll(); await f.ack('RECEIVED')
  await prisma.displayCommand.update({ where: { id: f.command.id }, data: { expiresAt: new Date(Date.now() - 1000) } })
  assert.deepEqual(await f.poll(), [])
  assert.equal((await f.row()).status, 'EXPIRED')
  const refused = await f.ack('PROCESSING')
  assert.equal(refused.statusCode, 409)
  assert.equal(refused.json().error.code, 'COMMAND_EXPIRED')
})

test('a screen cannot report on another screen\'s command', { skip: !enabled }, async () => {
  const [mine, other] = [await fixture(), await fixture()]
  await mine.poll(); await other.poll()
  const token = randomUUID()
  await prisma.display.update({ where: { id: other.display.id }, data: { deviceTokenHash: hashSecret(token) } })
  const response = await app.inject({ method: 'POST', url: `/api/device/commands/${mine.command.id}/ack`, headers: { authorization: `Bearer ${token}` }, payload: { status: 'SUCCEEDED' } })
  assert.equal(response.statusCode, 404)
  assert.equal((await mine.row()).status, 'DELIVERED')
})

async function operator(role = 'ADMIN') {
  const user = await prisma.user.create({ data: { email: `commands-${randomUUID()}@example.test`, role, accountStatus: 'ACTIVE' } })
  const headers = { authorization: `Bearer ${(await issueTokens(user.id, role, undefined, { mfaVerifiedAt: new Date() })).accessToken}` }
  const send = (displayId: string, commandType: string, idempotencyKey = randomUUID()) => app.inject({ method: 'POST', url: `/api/admin/displays/${displayId}/commands`, headers, payload: { commandType, idempotencyKey } })
  return { headers, send }
}

test('a command is queued only for a screen that has said it can carry it out', { skip: !enabled }, async () => {
  const { send } = await operator()
  const f = await fixture()
  const report = (supportedCommands?: string[]) => app.inject({ method: 'POST', url: '/api/device/heartbeat', headers: f.headers, payload: { appVersion: 'test', supportedCommands } })
  // A player that predates the list keeps the commands it always had.
  assert.equal((await send(f.display.id, 'RESTART_PLAYER')).statusCode, 200)
  for (const type of ['PAUSE_PLAYBACK', 'RESUME_PLAYBACK', 'REBOOT_DEVICE', 'RETRIEVE_DIAGNOSTICS', 'CHECK_UPDATES']) {
    const refused = await send(f.display.id, type)
    assert.deepEqual([refused.statusCode, refused.json().error.code], [409, 'COMMAND_NOT_SUPPORTED'], type)
  }
  assert.equal((await report(['PAUSE_PLAYBACK', 'RETRIEVE_DIAGNOSTICS', 'FORMAT_DISK'])).statusCode, 200)
  assert.deepEqual((await prisma.display.findUniqueOrThrow({ where: { id: f.display.id } })).supportedCommands, ['PAUSE_PLAYBACK', 'RETRIEVE_DIAGNOSTICS'])
  const key = randomUUID()
  const sent = await Promise.all([send(f.display.id, 'PAUSE_PLAYBACK', key), send(f.display.id, 'PAUSE_PLAYBACK', key)])
  assert.equal(new Set(sent.map(response => response.json().data.id)).size, 1, 'a repeated request is one command')
  assert.equal((await send(f.display.id, 'REBOOT_DEVICE')).statusCode, 409)
  assert.equal((await send(f.display.id, 'FORMAT_DISK')).statusCode, 422)
  // An older player installed again no longer claims what the newer one could do.
  await report()
  assert.equal((await send(f.display.id, 'PAUSE_PLAYBACK')).statusCode, 409)
})

test('only a signed-in operator with device rights may send a command', { skip: !enabled }, async () => {
  const f = await fixture()
  const url = `/api/admin/displays/${f.display.id}/commands`
  const payload = { commandType: 'RESTART_PLAYER', idempotencyKey: randomUUID() }
  assert.equal((await app.inject({ method: 'POST', url, payload })).statusCode, 401)
  assert.equal((await app.inject({ method: 'POST', url, headers: f.headers, payload })).statusCode, 401)
  assert.equal((await (await operator('CLIENT')).send(f.display.id, 'RESTART_PLAYER')).statusCode, 403)
})

test('the outcome is recorded truthfully: reason, bounded result and audit', { skip: !enabled }, async () => {
  const reboot = await fixture('REBOOT_DEVICE')
  await reboot.poll(); await reboot.ack('PROCESSING')
  assert.ok((await reboot.row()).startedAt)
  await reboot.ack('UNSUPPORTED', { errorCode: 'UNSUPPORTED_COMMAND', errorMessage: 'Device owner required token=abc' })
  const refused = await reboot.row()
  assert.deepEqual([refused.status, refused.errorCode, refused.error?.includes('abc')], ['FAILED', 'UNSUPPORTED_COMMAND', false])

  const diagnostics = await fixture('RETRIEVE_DIAGNOSTICS')
  await diagnostics.poll(); await diagnostics.ack('PROCESSING')
  await diagnostics.ack('SUCCEEDED', { result: { appVersion: '1.0', pendingProofs: 3, validatedInternet: true, storageFreeBytes: -1, deviceToken: 'secret', model: '<script>', recentErrors: ['Bearer abc.def failed', 'x'.repeat(900)] } })
  const result = (await diagnostics.row()).result as Record<string, unknown>
  assert.deepEqual(Object.keys(result).sort(), ['appVersion', 'pendingProofs', 'recentErrors', 'validatedInternet'])
  assert.equal(JSON.stringify(result).includes('abc.def'), false)
  const listed = (await app.inject({ url: `/api/admin/displays/${diagnostics.display.id}/commands`, headers: (await operator()).headers })).json().data[0]
  assert.equal(listed.result.pendingProofs, 3)
  for (const [f, action] of [[reboot, 'DISPLAY_COMMAND_FAILED'], [diagnostics, 'DISPLAY_COMMAND_ACKNOWLEDGED']] as const) {
    await f.ack(action.endsWith('FAILED') ? 'FAILED' : 'SUCCEEDED')
    assert.equal(await prisma.auditLog.count({ where: { entityId: f.display.id, action } }), 1, 'a repeated answer is audited once')
  }
})
test.after(async () => { await app.close(); await prisma.$disconnect() })

test('a command closed after the screen was allowed to start it still records what happened', { skip: !enabled }, async () => {
  for (const [close, outcome, recorded] of [['CANCELLED', 'SUCCEEDED', 'ACKNOWLEDGED'], ['EXPIRED', 'FAILED', 'FAILED']] as const) {
    const f = await fixture('PAUSE_PLAYBACK')
    await f.poll(); await f.ack('PROCESSING')
    const past = new Date(Date.now() - 1000)
    await prisma.displayCommand.update({ where: { id: f.command.id }, data: close === 'EXPIRED' ? { expiresAt: past, status: close } : { status: close } })
    assert.equal((await f.ack('PROCESSING')).statusCode, 409, 'it may not be started now')
    assert.equal((await f.ack('RECEIVED')).statusCode, 409)
    assert.equal((await f.ack(outcome)).statusCode, 200)
    assert.equal((await f.row()).status, recorded)
    assert.equal((await f.ack(outcome)).statusCode, 200, 'a repeated report is answered')
    const audit = await prisma.auditLog.findMany({ where: { entityId: f.display.id, action: `DISPLAY_COMMAND_${recorded}` } })
    assert.deepEqual(audit.map(entry => (entry.after as { closedAs?: string }).closedAs), [close])
  }
})

test('a command closed before the screen was allowed to start it stays closed', { skip: !enabled }, async () => {
  for (const status of ['CANCELLED', 'EXPIRED']) {
    const f = await fixture('PAUSE_PLAYBACK')
    await f.poll(); await f.ack('RECEIVED')
    await prisma.displayCommand.update({ where: { id: f.command.id }, data: { status } })
    assert.equal((await f.ack('SUCCEEDED')).json().error.code, 'COMMAND_CLOSED')
    assert.equal((await f.row()).status, status)
  }
  const unpair = await fixture('UNPAIR', null)
  await unpair.poll(); await unpair.ack('PROCESSING')
  await prisma.displayCommand.update({ where: { id: unpair.command.id }, data: { status: 'CANCELLED', error: 'SUPERSEDED_BY_SCREEN_REPAIR' } })
  assert.equal((await unpair.ack('SUCCEEDED')).statusCode, 409, 'a superseded unpair must not end the new pairing')
  assert.ok((await prisma.display.findUniqueOrThrow({ where: { id: unpair.display.id } })).deviceTokenHash)
})

test('unpairing leaves no command for the next device and ends device management at once', { skip: !enabled }, async () => {
  const f = await fixture('UNPAIR', null)
  const reboot = await prisma.displayCommand.create({ data: { displayId: f.display.id, commandType: 'REBOOT_DEVICE' } })
  const enrolled = await app.inject({ method: 'POST', url: '/api/deviceos/enroll', headers: f.headers, payload: {} })
  assert.equal(enrolled.statusCode, 200, enrolled.body)
  const management = { authorization: `Bearer ${enrolled.json().data.deviceToken}` }
  assert.equal((await app.inject({ url: '/api/deviceos/commands', headers: management })).statusCode, 200)
  await f.poll(); await f.ack('PROCESSING')
  assert.equal((await f.ack('SUCCEEDED')).statusCode, 200)
  assert.equal((await f.row()).status, 'ACKNOWLEDGED')
  assert.equal((await prisma.displayCommand.findUniqueOrThrow({ where: { id: reboot.id } })).status, 'CANCELLED')
  assert.equal((await app.inject({ url: '/api/deviceos/commands', headers: management })).statusCode, 401)
  assert.equal((await prisma.managedDevice.findUniqueOrThrow({ where: { displayId: f.display.id } })).enrollmentStatus, 'REVOKED')
})
