import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { app } from './server.js'
import { prisma } from './prisma.js'
import { hashSecret } from './http.js'
import { DISPLAY_COMMAND_DELIVERY_LEASE_MS } from './domain/display-command.js'

const enabled = process.env.OORO_DELIVERY_TESTS === 'true' && /ooro_test/.test(process.env.DATABASE_URL ?? '')

async function fixture(commandType = 'RESTART_PLAYER', expiresAt: Date | null = new Date(Date.now() + 600_000)) {
  const token = randomUUID()
  const headers = { authorization: `Bearer ${token}` }
  const display = await prisma.display.create({ data: { deviceId: `command-${token}`, name: 'Synthetic command screen', deviceTokenHash: hashSecret(token), state: 'READY', pairingStatus: 'PAIRED' } })
  const command = await prisma.displayCommand.create({ data: { displayId: display.id, commandType, expiresAt } })
  const poll = async (): Promise<string[]> => (await app.inject({ url: '/api/device/commands', headers })).json().data.map((row: { id: string }) => row.id)
  const ack = (status: string) => app.inject({ method: 'POST', url: `/api/device/commands/${command.id}/ack`, headers, payload: { status } })
  const row = () => prisma.displayCommand.findUniqueOrThrow({ where: { id: command.id } })
  return { display, command, poll, ack, row }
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
test.after(async () => { await app.close(); await prisma.$disconnect() })
